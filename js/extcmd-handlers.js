// extcmd-handlers.js — Extended commands (#-commands).
//
// C ref: cmd.c doextcmd()/extcmdlist[]/extcmds_match(), win/tty/getline.c
// tty_get_ext_cmd()/hooked_tty_getlin(), win/tty/topl.c tty_yn_function().
//
// Implements the '#' extended-command entry: the "#" prompt, command-line
// completion echo (autocomplete), and a faithful subset of the individual
// extended commands the recorded sessions exercise (#jump, #twoweapon,
// #levelchange, #pray, #enhance, #chat, #sit).

import { game } from './gstate.js';
import { Deaf_hero } from './youprop.js';
import { nhgetch, xwaitforspace_quit, xwaitforspace_note } from './input.js';
import { pline, pline_vision_flush, StatusRows, topl_more, update_topl, y_n, flush_screen, m_at, vobj_at, render_map_to_grid, render_map_row_to_grid, blank_status_rows, status_sweep, status_cuts_snapshot, apply_status_cuts, newsym, remember_topl, yn_prompt_history, msghist } from './display.js';
import { NO_COLOR, ATR_INVERSE } from './terminal.js';
import { menuHeadStyle } from './menuattr.js';
import {
    obj_doname, floor_object_name, classOrder, sortloot, SORTLOOT_LOOT, SORTLOOT_INVLET, SORTLOOT_PACK, mergable,
    name_inventory_object, call_inventory_object, doorganize, docall, call_ok, GETOBJ_EXCLUDE,
    addinv, let_to_name, report_merge_discovery,
    wiz_identify, renderWindowScreen, renderMenuLines, select_command_menu, menu_page_pending, useup, xname,
    doattributes, dodrop, doremring, dotravel_target, dopay, doperminv,
    dopickup, doputon, dowieldquiver, dothrow, dotravel, dowear, dowield,
    doprinuse, dofire, ddoinv, dotypeinv, dodiscovered, dolook, doswapweapon,
    dotakeoff, doprring, doprtool, doprwep, doprgold, dopramulet,
    doprarm, near_capacity, worn_extrinsic,
} from './invent.js';
import { pluslvl, losexp, rank_of } from './exper.js';
import { MAXULEV, IS_WALL, SDOOR, BOLT_LIM, STRAT_WAITMASK, JUMPING,
         IS_FOUNTAIN, IS_SINK, IS_THRONE, IS_ALTAR, COLNO, ROWNO,
         QBUFSZ, VIBRATING_SQUARE, D_NODOOR, D_BROKEN, D_ISOPEN,
         D_CLOSED, D_LOCKED, D_TRAPPED, IS_GRAVE, TIMEOUT,
         SHOPBASE, SHOP_DOOR_COST, ECMD_TIME, ECMD_CANCEL, ECMD_FAIL,
    is_pool, is_lava } from './const.js';
import { is_undead_flag, is_demon_flag, humanoid, nohands, nolimbs, hides_under_flag, mflags1_of, M1_SLITHY } from './monflags_data.js';
import { couldsee, Blind } from './vision.js';
import { align_gname, halu_gname } from './role.js';
import { map_invisible, doredraw, stairway_at } from './display.js';
import { STATUE, objects, place_object, weight, COIN_CLASS, CORPSE, STRANGE_OBJECT, CHEST } from './mkobj.js';
import { delobj, stackobj, doddrop, yname, ysimple_name,
         flush_addinv_plines } from './invent.js';
import { is_worn, wearing_armor, inventoryArray, select_off,
         dismiss_invent_screen, corner_menu_destroyed, paintMenuLine, query_category, splitobj, unsplitobj } from './invent.js';
import { exercise, acurr_eff } from './attrib.js';
import { livelog_printf, LL_WISH, LL_CONDUCT, LL_ARTIFACT } from './livelog.js';
import { rn2, rnd } from './rng.js';
import { A_STR, A_WIS, A_DEX, POLY_CONTROLLED, UNENCUMBERED, TT_BEARTRAP, TT_PIT, TT_WEB, TT_LAVA, TT_INFLOOR,
         TT_BURIEDBALL, LEFT_SIDE, RIGHT_SIDE, KILLED_BY, LEG, FORCETRAP, TOOKPLUNGE } from './const.js';
import { nomul, getpos, get_valid_jump_position, set_jumping_is_magic, is_valid_jump_pos, getpos_render, jump_landing, jump_hilite_first_cursor, do_run, do_run_prefixed, do_look_full, do_farlook } from './hack.js';
import { dotwoweapon } from './wield.js';
import { doride, stucksteed } from './steed.js';
import { doenhance } from './enhance.js';
import { dorub, dowipe, doapply, display_jump_positions } from './apply.js';
import { readobjnam } from './readobjnam.js';
import { hold_another_object, encumber_msg, objects_at, otense, will_feel_cockatrice,
         feel_cockatrice, obj_extract_self } from './invent.js';
import { cxname, The, thesimpleoname, simpleonames, an } from './objnam.js';
import { artifact_origin, is_magic_key, autokey, touch_artifact, doinvoke as art_doinvoke } from './artifact.js';
import { ONAME_WISH, ONAME_KNOW_ARTI, IRONBARS, ICE, Is_airlevel,
         Is_waterlevel, PICK_ONE } from './const.js';
import { begin_burn } from './timeout.js';
import { rn1 } from './rng.js';
import { HORN_OF_PLENTY, TALLOW_CANDLE, WAX_CANDLE, POT_OIL, OIL_LAMP, MAGIC_LAMP,
         CAN_OF_GREASE, FOOD_RATION, CRAM_RATION, LEMBAS_WAFER, VENOM_CLASS,
         POTION_CLASS } from './mkobj.js';
import { query_objlist, INVORDER_SORT, INCLUDE_VENOM, USE_INVLET, SIGNAL_NOMENU } from './pickup.js';
import { getobj, GETOBJ_PROMPT, consume_obj_charge, ansimpleoname, askchain, ggetobj, currency } from './invent.js';
import { container_at, able_to_loot, tipcontainer, tip_ok, menu_style,
         u_handsy, add_valid_menu_class, allow_category,
         explain_container_prompt, out_container, in_container, query_classes,
         ck_bag, is_worn_by_type, menu_class_present,
         PICK_ANY, ALL_TYPES, ALL_TYPES_SELECTED, UNPAID_TYPES, WORN_TYPES, CHOOSE_ALL,
         BUCX_TYPES, JUSTPICKED } from './pickup.js';
import { AUTOUNLOCK_FORCE, KILLED_BY_AN, MENU_TRADITIONAL, MENU_COMBINATION, MENU_FULL, ALL_FINISHED, EXT_ENCUMBER, OBJ_FREE, OBJ_CONTAINED, OBJ_FLOOR, OBJ_INVENT, OBJ_ONBILL, OBJ_DELETED, SELL_NORMAL } from './const.js';
import { vtense } from './dothrow.js';
import { tiphat } from './sounds.js';
import { dopray as pray_dopray, dosacrifice } from './pray.js';
import { dosit } from './sit.js';
import { do_mgivenname, bogusmon, roguename, rndmonnam } from './do_name.js';
import { rn2_on_display_rng } from './disprng.js';
import { glyph_at, Hallucination_u, obj_to_glyph, flash_obj_glyph, menu_glyph_sym, textwin_line, utf8_symhandling } from './display.js';
import { lock_action } from './lock.js';
import { object_from_map, pg_glyph_at } from './pager.js';
import { dodip, dodrink } from './potion.js';
import { dogenocided, do_gamelog, doconduct, dovanquished, doborn } from './insight.js';
import { isok } from './hacklib.js';
import { Monnam, canspotmon, mon_nam, oc_wldam, killed, x_monnam } from './uhitm.js';
import { domonnoise } from './sounds.js';
import { build_overview_lines, surface, ceiling, print_dungeon_lines } from './dungeon.js';
import { doextversion, doversion } from './version.js';
import { name_to_pmidx, monster_by_pmidx } from './makemon.js';
import { polyok_flag } from './monflags_data.js';
import { polymon, newman, domonability, PM_HUMAN } from './polyself.js';
import { obj_resists, resist, dozap, wishcmdassist, wish_history_add, wish_history_first, wish_history_menu } from './zap.js';
import { timed_prop, wiz_timeout_queue } from './timeout.js';
import { dobugreport } from './report.js';
import { docast, dowizcast, dovspell } from './spell.js';
import { dodown, doup } from './do.js';
import { doengrave, can_reach_floor } from './engrave.js';
import { dotogglepickup, map_menu_cmd, mapped_menu_cmds, default_menu_cmds } from './options.js';
import { doclassdisco, rename_disco } from './o_init.js';
import { doread } from './read.js';
import { dotelecmd } from './teleport.js';
import { doset, dosetSimple } from './doset.js';
import { wiz_light_sources } from './light.js';
import { wiz_debug_cmd_bury } from './dig.js';
import { doeat } from './eat.js';
import { dohelp, hmenu_dohistory } from './pager.js';
import { dokick } from './dokick.js';
import { doextlist, dosuspend_core, dosh_core } from './cmd.js';
import { safe_qbuf, mon_beside, loot_mon, reverse_loot, removed_from_icebox, observe_quantum_cat, boh_loss, set_loot_reset_justpicked } from './pickup.js';
import { M_AP_TYPE, M_AP_FURNITURE, M_AP_OBJECT } from './const.js';
import { mungspaces } from './hacklib.js';
import { history_command, request_history, undo_enabled } from './undo.js';

// ── extcmd flag bits (only the ones we filter on) ──
// C ref: hack.h AUTOCOMPLETE / WIZMODECMD / CMD_NOT_AVAILABLE / INTERNALCMD.
const AUTOCOMPLETE = 0x1;
const WIZMODECMD = 0x2;
const CMD_NOT_AVAILABLE = 0x4;
const INTERNALCMD = 0x8;

// extcmds_match flag args (C: ECM_* in hack.h)
const ECM_NOFLAGS = 0;
const ECM_IGNOREAC = 0x1;   // ignore the AUTOCOMPLETE requirement
const ECM_EXACTMATCH = 0x2; // require exact (full) name match

// The extended-command table.  C ref: cmd.c extcmdlist[]: [ef_txt, flagbits,
// ef_desc].  Only the matching-relevant flag bits are kept (AUTOCOMPLETE/
// WIZMODECMD/CMD_NOT_AVAILABLE/INTERNALCMD); order mirrors C so matchlist
// indexes stay stable.  ef_desc is null for INTERNALCMD entries, as in C.
// Recorder build defines DEBUG, so every #ifdef DEBUG/NH_DEVEL_STATUS entry is present.
const EXTCMDLIST = [
    ["#", 0, "enter and perform an extended command"],
    ["?", AUTOCOMPLETE, "list all extended commands"],
    ["adjust", AUTOCOMPLETE, "adjust inventory letters"],
    ["annotate", AUTOCOMPLETE, "name current level"],
    ["apply", 0, "apply (use) a tool (pick-axe, key, lamp...)"],
    ["attributes", 0, "show your attributes"],
    ["autopickup", 0, "toggle the 'autopickup' option on/off"],
    ["bugreport", 0, "file a bug report"],
    ["call", 0, "name a monster, specific object, or type of object"],
    ["cast", 0, "zap (cast) a spell"],
    ["chat", AUTOCOMPLETE, "talk to someone"],
    ["chronicle", AUTOCOMPLETE, "show journal of major events"],
    ["close", 0, "close a door"],
    ["conduct", AUTOCOMPLETE, "list voluntary challenges you have maintained"],
    ["debugfuzzer", WIZMODECMD, "start the fuzz tester"],
    ["dip", AUTOCOMPLETE, "dip an object into something"],
    ["down", 0, "go down a staircase"],
    ["drop", 0, "drop an item"],
    ["droptype", 0, "drop specific item types"],
    ["eat", 0, "eat something"],
    ["engrave", 0, "engrave writing on the floor"],
    ["enhance", AUTOCOMPLETE, "advance or check weapon and spell skills"],
    ["exploremode", 0, "enter explore (discovery) mode"],
    ["fight", 0, "prefix: force fight even if you don't see a monster"],
    ["fire", 0, "fire ammunition from quiver"],
    ["force", AUTOCOMPLETE, "force a lock"],
    ["genocided", AUTOCOMPLETE, "list monsters that have been genocided or become extinct"],
    ["glance", 0, "show what type of thing a map symbol corresponds to"],
    ["help", 0, "give a help message"],
    ["herecmdmenu", AUTOCOMPLETE, "show menu of commands you can do here"],
    ["history", AUTOCOMPLETE, "show a summary of the game's development"],
    ["inventory", 0, "show your inventory"],
    ["inventtype", 0, "show inventory of one specific item class"],
    ["invoke", AUTOCOMPLETE, "invoke an object's special powers"],
    ["jump", AUTOCOMPLETE, "jump to another location"],
    ["kick", 0, "kick something"],
    ["known", 0, "show what object types have been discovered"],
    ["knownclass", 0, "show discovered types for one class of objects"],
    ["levelchange", AUTOCOMPLETE | WIZMODECMD, "change experience level"],
    ["lightsources", AUTOCOMPLETE | WIZMODECMD, "show mobile light sources"],
    ["look", 0, "look at what is here"],
    ["lookaround", 0, "describe what you can see"],
    ["loot", AUTOCOMPLETE, "loot a box on the floor"],
    ["migratemons", AUTOCOMPLETE | WIZMODECMD, "show migrating monsters and migrate N random ones"],
    ["monster", AUTOCOMPLETE, "use monster's special ability"],
    ["name", AUTOCOMPLETE, "same as call; name a monster or object or object type"],
    ["offer", AUTOCOMPLETE, "offer a sacrifice to the gods"],
    ["open", 0, "open a door"],
    ["options", 0, "show option settings"],
    ["optionsfull", 0, "show all option settings, possibly change them"],
    ["overview", AUTOCOMPLETE, "show a summary of the explored dungeon"],
    ["panic", AUTOCOMPLETE | WIZMODECMD, "test panic routine (fatal to game)"],
    ["pay", 0, "pay your shopping bill"],
    ["perminv", 0, "scroll persistent inventory display"],
    ["pickup", 0, "pick up things at the current location"],
    ["polyself", AUTOCOMPLETE | WIZMODECMD, "polymorph self"],
    ["pray", AUTOCOMPLETE, "pray to the gods for help"],
    ["prevmsg", 0, "view recent game messages"],
    ["puton", 0, "put on an accessory (ring, amulet, etc)"],
    ["quaff", 0, "quaff (drink) something"],
    ["quit", AUTOCOMPLETE, "exit without saving current game"],
    ["quiver", 0, "select ammunition for quiver"],
    ["read", 0, "read a scroll or spellbook"],
    ["redo", 0, "take back an undo"],
    ["redraw", 0, "redraw screen"],
    ["remove", 0, "remove an accessory (ring, amulet, etc)"],
    ["repeat", 0, "repeat a previous command"],
    ["reqmenu", 0, "prefix: request menu or modify command"],
    ["retravel", 0, "travel to previously selected travel location"],
    ["ride", AUTOCOMPLETE, "mount or dismount a saddled steed"],
    ["rub", AUTOCOMPLETE, "rub a lamp or a stone"],
    ["run", 0, "prefix: run until something interesting is seen"],
    ["rush", 0, "prefix: rush until something interesting is seen"],
    ["save", 0, "save the game and exit"],
    ["saveoptions", 0, "save the game configuration"],
    ["search", 0, "search for traps and secret doors"],
    ["seeall", 0, "show all equipment in use"],
    ["seeamulet", 0, "show the amulet currently worn"],
    ["seearmor", 0, "show the armor currently worn"],
    ["seerings", 0, "show the ring(s) currently worn"],
    ["seetools", 0, "show the tools currently in use"],
    ["seeweapon", 0, "show the weapon currently wielded"],
    ["shell", 0, "leave game to enter a sub-shell ('exit' to come back)"],
    ["showgold", 0, "show gold, possibly shop credit or debt"],
    ["showspells", 0, "list and reorder known spells"],
    ["showtrap", 0, "describe an adjacent, discovered trap"],
    ["sit", AUTOCOMPLETE, "sit down"],
    ["stats", AUTOCOMPLETE | WIZMODECMD, "show memory statistics"],
    ["suspend", 0, "push game to background ('fg' to come back)"],
    ["swap", 0, "swap wielded and secondary weapons"],
    ["takeoff", 0, "take off one piece of armor"],
    ["takeoffall", 0, "remove all armor"],
    ["teleport", 0, "teleport around the level"],
    ["terrain", AUTOCOMPLETE, "view map without monsters or objects obstructing it"],
    ["therecmdmenu", AUTOCOMPLETE, "menu of commands you can do from here to adjacent spot"],
    ["throw", 0, "throw something"],
    ["timeout", AUTOCOMPLETE | WIZMODECMD, "look at timeout queue and hero's timed intrinsics"],
    ["tip", AUTOCOMPLETE, "empty a container"],
    ["toggle", 0, "toggle boolean option"],
    ["travel", 0, "travel to a specific location on the map"],
    ["turn", AUTOCOMPLETE, "turn undead away"],
    ["twoweapon", 0, "toggle two-weapon combat"],
    ["undo", 0, "take back the last move"],
    ["untrap", AUTOCOMPLETE, "untrap something"],
    ["up", 0, "go up a staircase"],
    ["vanquished", AUTOCOMPLETE, "list vanquished monsters"],
    ["version", AUTOCOMPLETE, "list compile time options for this version of NetHack"],
    ["versionshort", 0, "show version and date+time program was built"],
    ["vision", AUTOCOMPLETE | WIZMODECMD, "show vision array"],
    ["wait", 0, "rest one move while doing nothing"],
    ["wear", 0, "wear a piece of armor"],
    ["whatdoes", 0, "tell what a command does"],
    ["whatis", 0, "show what type of thing a symbol corresponds to"],
    ["wield", 0, "wield (put in use) a weapon"],
    ["wipe", AUTOCOMPLETE, "wipe off your face"],
    ["wizborn", WIZMODECMD, "show stats of monsters created"],
    ["wizbury", AUTOCOMPLETE | WIZMODECMD, "bury objs under and around you"],
    ["wizcast", WIZMODECMD, "cast any spell"],
    ["wizcustom", WIZMODECMD, "show customized glyphs"],
    ["wizdetect", WIZMODECMD, "reveal hidden things within a small radius"],
    ["wizdispmacros", AUTOCOMPLETE | WIZMODECMD, "validate the display macro ranges"],
    ["wizfliplevel", WIZMODECMD, "flip the level"],
    ["wizgenesis", WIZMODECMD, "create a monster"],
    ["wizidentify", WIZMODECMD, "identify all items in inventory"],
    ["wizintrinsic", AUTOCOMPLETE | WIZMODECMD, "set an intrinsic"],
    ["wizkill", AUTOCOMPLETE | WIZMODECMD, "slay a monster"],
    ["wizlevelport", WIZMODECMD, "teleport to another level"],
    ["wizloaddes", WIZMODECMD, "load and execute a des-file lua script"],
    ["wizloadlua", WIZMODECMD, "load and execute a lua script"],
    ["wizobjprobs", WIZMODECMD, "list object generation probabilities"],
    ["wizmakemap", WIZMODECMD, "recreate the current level"],
    ["wizmap", WIZMODECMD, "map the level"],
    ["wizmondiff", AUTOCOMPLETE | WIZMODECMD, "validate the difficulty ratings of monsters"],
    ["wizrumorcheck", AUTOCOMPLETE | WIZMODECMD, "verify rumor boundaries"],
    ["wizseenv", AUTOCOMPLETE | WIZMODECMD, "show map locations' seen vectors"],
    ["wizshownhuuid", AUTOCOMPLETE | WIZMODECMD, "show NHUUID for this game"],
    ["wizsmell", AUTOCOMPLETE | WIZMODECMD, "smell monster"],
    ["wiztelekinesis", AUTOCOMPLETE | WIZMODECMD, "telekinesis"],
    ["wizwhere", AUTOCOMPLETE | WIZMODECMD, "show locations of special levels"],
    ["wizwish", WIZMODECMD, "wish for something"],
    ["wmode", AUTOCOMPLETE | WIZMODECMD, "show wall modes"],
    ["zap", 0, "zap a wand"],
    ["movewest", 0, "move west (screen left)"],
    ["movenorthwest", 0, "move northwest (screen upper left)"],
    ["movenorth", 0, "move north (screen up)"],
    ["movenortheast", 0, "move northeast (screen upper right)"],
    ["moveeast", 0, "move east (screen right)"],
    ["movesoutheast", 0, "move southeast (screen lower right)"],
    ["movesouth", 0, "move south (screen down)"],
    ["movesouthwest", 0, "move southwest (screen lower left)"],
    ["rushwest", 0, "rush west (screen left)"],
    ["rushnorthwest", 0, "rush northwest (screen upper left)"],
    ["rushnorth", 0, "rush north (screen up)"],
    ["rushnortheast", 0, "rush northeast (screen upper right)"],
    ["rusheast", 0, "rush east (screen right)"],
    ["rushsoutheast", 0, "rush southeast (screen lower right)"],
    ["rushsouth", 0, "rush south (screen down)"],
    ["rushsouthwest", 0, "rush southwest (screen lower left)"],
    ["runwest", 0, "run west (screen left)"],
    ["runnorthwest", 0, "run northwest (screen upper left)"],
    ["runnorth", 0, "run north (screen up)"],
    ["runnortheast", 0, "run northeast (screen upper right)"],
    ["runeast", 0, "run east (screen right)"],
    ["runsoutheast", 0, "run southeast (screen lower right)"],
    ["runsouth", 0, "run south (screen down)"],
    ["runsouthwest", 0, "run southwest (screen lower left)"],
    ["clicklook", INTERNALCMD, null],
    ["mouseaction", INTERNALCMD, null],
    ["altadjust", INTERNALCMD, null],
    ["altdip", INTERNALCMD, null],
    ["alttakeoff", INTERNALCMD, null],
    ["altunwield", INTERNALCMD, null],
];

function isWizard() { return !!game.flags?.debug; }

// C ref: cmd.c extcmds_match().  Returns the list of matching extcmdlist
// indexes for `findstr` under the given flags.
function extcmds_match(findstr, ecmflags) {
    const ignoreac = (ecmflags & ECM_IGNOREAC) !== 0;
    const exactmatch = (ecmflags & ECM_EXACTMATCH) !== 0;
    const fslen = findstr ? findstr.length : 0;
    const out = [];
    for (let i = 0; i < EXTCMDLIST.length; i++) {
        const [txt, flags] = EXTCMDLIST[i];
        if (flags & (CMD_NOT_AVAILABLE | INTERNALCMD)) continue;
        if (!isWizard() && (flags & WIZMODECMD)) continue;
        if (!ignoreac && !(flags & AUTOCOMPLETE)) continue;
        if (findstr == null) {
            out.push(i);
        } else if (exactmatch) {
            if (findstr.toLowerCase() === txt.toLowerCase()) out.push(i);
        } else {
            if (txt.slice(0, fslen).toLowerCase() === findstr.toLowerCase()) out.push(i);
        }
    }
    return out;
}

// C ref: win/tty/getline.c ext_cmd_getlin_hook() — if the typed prefix
// uniquely identifies an AUTOCOMPLETE command, expand it to the full name.
// Returns the expanded string, or null when there is no unique expansion.
function ext_cmd_getlin_hook(base) {
    const matches = extcmds_match(base, ECM_NOFLAGS);
    if (matches.length === 1)
        return EXTCMDLIST[matches[0]][0];
    return null;
}


// Render the top-line getline prompt: clear row 0, draw "<query> <buf>", cursor
// parked right after the typed text (the autocompleted tail draws, but the
// cursor sits at the end of what was actually typed).
// C ref: win/tty/getline.c hooked_tty_getlin(); topl.c topl_putsym() wraps HARD
// at col 79 (`curx==CO-1 -> topl_putsym('\n')`), distinct from display.js's
// wrap_topl() word-wrap for update_topl — don't reuse that here.  Unaffected
// when query+buffer stays under 79 chars (the ordinary case).
const TOPL_CO = 80;
const TOPL_WRAP = TOPL_CO - 1;

// C ref: topl.c topl_putsym() cursor effect only (ttyDisplay->curx/cury), used
// to replay getline.c's "\b" / " " echoes.  A '\b' at curx == 0 on a wrapped
// row first jumps to column CO - 1 on the row above, and then backs up
// one; any other character advances it, wrapping lazily at CO - 1.  The
// tracked cursor is history dependent: erasing the character that wrapped onto
// row 1 leaves it at (0, 1), not at the (CO - 1, 0) a pure index -> (col, row)
// map gives.
function topl_putsyms_cursor(t, str) {
    for (const c of str) {
        if (c === '\b') {
            if (t.x === 0 && t.y > 0) { t.x = TOPL_CO - 1; t.y--; }
            t.x--;
        } else {
            if (t.x === TOPL_CO - 1) { t.x = 0; t.y++; }
            t.x++;
        }
    }
}

// draw_getlin() returns the cursor it parked, as {x, y}.  `cursorAt` replaces
// the index-derived cursor with the tracked tty cursor after an erase.
function draw_getlin(query, shown, cursorCol, cursorAt = null) {
    const disp = game?.nhDisplay;
    if (!disp?.setCell) return;
    const line = query + ' ' + shown;
    const rows = Math.max(1, Math.ceil(line.length / TOPL_WRAP));
    // C ref: tty_clear_nhwindow(NHW_MESSAGE) -> docorner(1, maxrow+1, 0) blanks
    // the rows the previous (longer) top line spilled onto and redraws the map
    // cells on them (row_refresh).  A getline "\b \b" echo (backspace, kill
    // char) is only putsyms(): it blanks the erased characters and never
    // touches the map, so `cursorAt` (set only for those echoes) skips it.
    const clearRows = Math.max(rows, game._getlin_rows || 1);
    // nomux_putch() skips a signed high byte, so the terminal keeps the cell
    // the previous echo left there (an autocompletion tail, say).
    const grid = disp.terminal?.grid;
    const kept = new Map();
    for (let i = 0; i < line.length; i++) {
        const code = line.charCodeAt(i);
        const cell = grid?.[Math.floor(i / TOPL_WRAP)]?.[i % TOPL_WRAP];
        if (code >= 0x80 && code <= 0xff && cell) kept.set(i, { ...cell });
    }
    for (let r = 0; r < clearRows && r < disp.rows; r++)
        for (let c = 0; c < disp.cols; c++) disp.setCell(c, r, ' ', NO_COLOR, 0);
    if (!cursorAt) {
        for (let r = Math.max(rows, 1); r < clearRows && r < disp.rows; r++)
            render_map_row_to_grid(r);
    }
    for (let i = 0; i < line.length; i++) {
        const r = Math.floor(i / TOPL_WRAP);
        if (r >= disp.rows) break;
        // topl_putsym(char) advances for signed high bytes, but nomux_putch
        // ignores their negative values. Keep their buffer/cursor positions.
        const code = line.charCodeAt(i);
        const old = kept.get(i);
        if (old) disp.setCell(i % TOPL_WRAP, r, old.ch, old.color, old.attr);
        else if (code < 0x80 || code > 0xff)
            disp.setCell(i % TOPL_WRAP, r, line[i], NO_COLOR, 0);
    }
    game._getlin_rows = rows;
    game._getlin_maxrows = Math.max(game._getlin_maxrows || 1, rows);
    // The newline is emitted lazily (only when the NEXT char would land on
    // col CO-1), so a cursor sitting exactly at col CO-1 stays on its row.
    const cr = cursorCol === 0 ? 0 : Math.floor((cursorCol - 1) / TOPL_WRAP);
    const cc = cursorCol - cr * TOPL_WRAP;
    const at = cursorAt || { x: cc, y: cr };
    const parked = { x: Math.min(at.x, disp.cols - 1), y: Math.min(at.y, disp.rows - 1) };
    disp.setCursor(parked.x, parked.y);
    return parked;
}

// C ref: win/tty/getline.c hooked_tty_getlin() — reads a line at the top line
// with an optional completion hook; each keystroke is its own captured screen
// frame.  Returns the typed string, or "\x1b" if escaped from an empty buffer.
export async function hooked_tty_getlin(query, hook) {
    // C ref: windows.c getlin() -- the plain (unhooked) prompt first drains the
    // command queue (cmdq_pop(): CQ_REPEAT while ^A replays, else CQ_CANNED):
    // queued KEYs become the answer (a '\n' ends it) and show as
    // "query answer" without a prompt; the first non-KEY entry it pops is
    // discarded and ends the drain.
    if (!hook) {
        const { cmdq_pop } = await import('./invent.js');
        const { CQ_CANNED, CQ_REPEAT, CMDQ_KEY } = await import('./const.js');
        const q = game.in_doagain ? CQ_REPEAT : CQ_CANNED;
        let answer = '', got = false, cq;
        while ((cq = cmdq_pop(q))) {
            if (cq.typ !== CMDQ_KEY) break;
            got = true;
            if (cq.key === 10) break;
            answer += String.fromCharCode(cq.key);
        }
        if (got) {
            await pline(`${query} ${answer}`);
            return answer;
        }
    }
    // C ref: win/tty/getline.c hooked_tty_getlin():53-54 — a pending top-line
    // message (toplin==NEED_MORE) is paged with --More-- before the getlin
    // prompt draws; ordinary command-initiated getlins already start with a
    // cleared top line, so this is a no-op for them (e.g. a confused scroll's
    // message before a level-teleport prompt, or #migratemons' "No monsters
    // currently migrating." before its own prompt).  pline() marks pending only
    // "softly" (game._toplinSoft, not _toplin — see pline()'s own comment); C's
    // toplin is unified and getline.c checks it unconditionally, so this reader
    // must catch both.
    const cur = game._pending_message || '';
    const softPending = !!cur && game._toplinSoft === cur;
    if ((game._toplin === 1 || softPending) && !game._winStop) {
        await topl_more();
    }
    if (game._toplin === 1 || softPending) {
        game._pending_message = '';
        game._toplin = 0;
        game._toplinSoft = null;
    }
    game._winStop = false;
    // C ref: getline.c:67 custompline() -> pline.c vpline():266-274 — a pending
    // vision_recalc() and flush_screen(1) run before the prompt is written, so
    // the map behind it is current (a light source just created, a door just
    // opened).  windows.c getlin() holds gb.bot_disabled around win_getlin, so
    // for a plain getlin (no hook) the status lines are NOT painted by that
    // flush; the tty_get_ext_cmd() hook prompt is called directly and does.
    {
        const old_bot_disabled = game.bot_disabled;
        const disp = game.nhDisplay;
        // flush_screen() here rebuilds the whole model screen, status rows
        // included; the real tty leaves them alone, so put them back.
        let kept = null, keptFrom = 0;
        const menuSearch = query === 'Search for:' && !!disp?.grid;
        if (menuSearch) {
            // C vpline() flushes changed glyphs even while a menu is up.
            // Leave unchanged map cells and the menu's other pixels alone.
            game.bot_disabled = true;
        } else if (!hook && disp?.grid) {
            game.bot_disabled = true;
            kept = [];
            keptFrom = disp.rows - StatusRows();
            for (let r = keptFrom; r < disp.rows; r++)
                kept.push(disp.grid[r].map((cell) => ({ ...cell })));
        }
        pline_vision_flush();
        if (menuSearch) render_map_to_grid(true);
        else await flush_screen(1);
        game.bot_disabled = old_bot_disabled;
        if (kept)
            for (let i = 0; i < kept.length; i++)
                kept[i].forEach((cell, c) => Object.assign(disp.grid[keptFrom + i][c], cell));
    }
    // C ref: getline.c:67 — the prompt is a SUPPRESS_HISTORY line, which
    // remember_topl()s whatever was on the top line.
    remember_topl();
    // C ref: getline.c:67 custompline(OVERRIDE_MSGTYPE | SUPPRESS_HISTORY,
    // "%s ", query) — vpline() still copies the prompt into gp.prevmsg, so a
    // Norep() message identical to the one before this getlin is shown again.
    game._prevmsg = `${query} `;

    // C ref: getline.c: tty_get_ext_cmd() sets suppress_history, so only that
    // prompt leaves nothing in the ^P history; any other getlin leaves
    // "<query> <typed text>" as the current message.
    const suppress_hist = hook === ext_cmd_getlin_hook;
    remember_topl();
    let typed = '';   // what the user actually typed (obufp/bufp content)
    let shown = '';   // what is displayed (typed, possibly autocompleted)
    let doprev = false;
    // draw_getlin()'s count of top-line rows this prompt has spilled onto; a
    // previous (longer) getlin must not make this one clear rows below its own.
    game._getlin_rows = 1;
    game._getlin_maxrows = 1;
    const base = (query + ' ').length; // column of first input char
    let tty = { x: 0, y: 0 };  // ttyDisplay->curx/cury as last parked
    let erased = null;         // tracked cursor left by a "\b" / "\b \b" echo
    const finish = (answer) => {
        // C ref: getline.c:213-215 clears WIN_MESSAGE on every exit.
        // Its cury retains wrapped rows even after backspace crosses upward.
        const disp = game.nhDisplay;
        for (let row = 0; row < (game._getlin_maxrows || 1); row++) {
            disp?.clearRow(row);
            if (row > 0) render_map_row_to_grid(row);
        }
        game._pending_message = '';
        game._toplin = 0;
        game._toplinSoft = null;
        game._toplinStale = null;
        game._getlin_rows = game._getlin_maxrows = 1;
        return answer;
    };

    // C ref: getline.c:63 custompline() replaces the top line with the prompt,
    // so a message left there by a previous yn_function() is gone for good.
    game._pending_message = '';
    for (;;) {
        // Cursor sits one past the typed characters.
        // C ref: getline.c NEWAUTOCOMP — typed chars are echoed as typed; the
        // hook rewrites the buffer but only the tail past them is drawn.
        if (!doprev) {
            tty = draw_getlin(query, typed + shown.slice(typed.length), base + typed.length, erased) || tty;
            erased = null;
        }
        // C ref: getline.c:81 — recall includes the current query and answer.
        game._toplines = query + ' ' + shown;
        game._toplines_move = null;
        const code = await nhgetch();

        // C cmd.c pgetchar() returns signed char: byte 0xff promotes to EOF
        // in getline.c:85. Unlike ESC, EOF cancels even a nonempty buffer.
        const eof = code === 0xff || code === -1;
        if (code === 27 || eof) {
            if (eof) (game.iflags || (game.iflags = {})).term_gone = 1;
            if (!eof && typed.length > 0) {
                // Clear current contents and keep prompting from the start.
                typed = '';
                shown = '';
                doprev = false;
                msghist().maxcol = msghist().maxrow;
                game._pending_message = '';
                game._toplin = 0;
                game._toplinSoft = null;
                // tty_clear_nhwindow() -> docorner(1, maxrow+1, 0): every row the
                // top line spilled onto since the last clear gets its map back,
                // even ones a "\b \b" echo had already blanked.
                game._getlin_rows = game._getlin_maxrows || 1;
                game._getlin_maxrows = 1;
                continue;
            }
            if (!suppress_hist) yn_prompt_history(`${query} `, eof ? shown : '');
            else game._toplines = ''; // C getline.c:217-220
            return finish('\x1b');
        }
        // C ref: getline.c:106-140 — temporarily leave the reader for ^P.
        if (code === 16) {
            const { doprev_message } = await import('./cmd.js');
            const mode = String(game.iflags?.prevmsg_window ?? 's')[0].toLowerCase();
            // ttyDisplay->inread is temporarily 0 in C here, but redotoplin() must know it is
            // answering a getlin (it only rewrites the top row, see doprev_message()).
            game._getlin_inread = true;
            // windows.c getlin() holds gb.bot_disabled around win_getlin (the
            // ext-command hook prompt is called directly and does not), so a
            // full-width history window's erase_menu_or_text() docrt() blanks
            // the status window and its flush_screen(1) cannot repaint it.
            const old_bot_disabled = game.bot_disabled;
            if (!hook) game.bot_disabled = true;
            game._menuOffx = undefined;
            try {
                if (mode === 's' || (mode === 'c' && !doprev)) {
                    if (!doprev) await doprev_message(); /* need two initially */
                    await doprev_message();
                    doprev = true;
                } else {
                    await doprev_message();
                    doprev = false;
                    msghist().maxcol = msghist().maxrow;
                }
            } finally {
                game._getlin_inread = false;
                game.bot_disabled = old_bot_disabled;
            }
            if (!hook && !old_bot_disabled && game._menuOffx === 0 && game.nhDisplay?.setCell) {
                game._statusClsBlank = true;
                game.botlx = true;
                blank_status_rows(game.nhDisplay);
            }
            continue;
        }
        if (doprev) {
            // Unlike yn_function(), getlin processes the key ending recall.
            doprev = false;
            msghist().maxcol = msghist().maxrow;
            game._pending_message = '';
            game._toplin = 0;
            game._toplinSoft = null;
        }
        if (code === 13 || code === 10) { // newline: done
            // C ref: ext_cmd_getlin_hook() writes the unique completion into the
            // buffer (obufp), so Return returns the completed command name, not
            // just what was typed (e.g. "l" -> "loot").  `shown` already holds
            // that completion (or the raw typed text when none applies).
            if (!suppress_hist) yn_prompt_history(`${query} `, shown);
            else game._toplines = ''; // C getline.c:217-220
            return finish(shown);
        }
        if (code === 8 || code === 127) { // backspace / delete-prev
            if (typed.length > 0) {
                // C ref: getline.c NEWAUTOCOMP backspace: truncates the buffer
                // at bufp (*bufp = 0); the hook is not re-run.  The echo is
                // "\b", a blank over the erased character and any guessed
                // tail, then "\b" back over each of them.
                const gone = shown.length - typed.length + 1;
                typed = typed.slice(0, -1);
                shown = shown.slice(0, typed.length);
                erased = { x: tty.x, y: tty.y };
                topl_putsyms_cursor(erased, '\b' + ' '.repeat(gone) + '\b'.repeat(gone));
            }
            continue;
        }
        // C ref: getline.c:196 `c == kill_char || c == '\177'` — the pty's
        // VKILL is ^U (unixtty.c kill_char = inittyb.kill_sym); it erases the
        // whole typed line, echoing a blank over any guessed tail, then
        // "\b \b" per character of the buffer.
        if (code === 21) {
            if (shown.length > 0) {
                erased = { x: tty.x, y: tty.y };
                topl_putsyms_cursor(erased, ' '.repeat(shown.length - typed.length)
                                            + '\b \b'.repeat(shown.length));
            }
            typed = '';
            shown = '';
            continue;
        }
        // C ref: getline.c:168 `bufp - obufp < BUFSZ - 1 && bufp - obufp < COLNO`
        // — the cap is COLNO (80) typed characters, not 79; the 80th character
        // is what pushes the echo onto a second screen row.
        if (code >= 32 && code !== 0x7f && typed.length < TOPL_CO) {
            // C: *bufp = c; bufp[1] = 0 writes into the buffer at the cursor,
            // so a prior hook rewrite of earlier chars (e.g. 'E' -> 'e') persists.
            shown = shown.slice(0, typed.length) + String.fromCharCode(code);
            typed += String.fromCharCode(code);
            const expanded = hook ? hook(shown) : null;
            if (expanded != null) shown = expanded;
        }
        // any other key: ignore (tty bell), reloop and redraw.
    }
}

// ── OPTIONS=extmenu — the '#' extended-command MENU ────────────────────────
// C ref: cmd.c extcmd_via_menu(), reached from getline.c tty_get_ext_cmd() when
// iflags.extmenu is set: '#' shows a PICK_ONE menu of AUTOCOMPLETE commands
// instead of the type-in prompt.  Each pick appends its accelerator to cbuf and
// re-filters until exactly one command remains — that's the selection.


// C ref: strutil.c pmatch_internal(..., ci=TRUE) — '*' matches zero or more
// characters, '?' matches exactly one.
export function pmatchi(patrn, strng) {
    if (!patrn.length) return !strng.length;
    const p = patrn[0];
    if (p === '*')
        return patrn.length === 1
            || pmatchi(patrn.slice(1), strng)
            || (strng.length > 0 && pmatchi(patrn, strng.slice(1)));
    if (!strng.length) return false;
    if (p !== '?' && p.toLowerCase() !== strng[0].toLowerCase()) return false;
    return pmatchi(patrn.slice(1), strng.slice(1));
}

// C ref: win/tty/wintty.c tty_end_menu() — the prompt is PREPENDED as two
// entries (a blank, then the prompt itself, which lands first), pages hold
// min(52, rows-1) entries, an entry needing the last screen column is cut to
// cols-2, and cw->cols is the widest entry + 2 but never below the morestr.
// Then tty_display_nhwindow(NHW_MENU): a menu whose maxrow reaches the screen
// height takes the whole screen, anything shorter floats as an overlay.
export function extcmd_end_menu(items, promptStr) {
    const rows = game.nhDisplay?.rows ?? 24;
    const cols = game.nhDisplay?.cols ?? 80;
    // tty_menu_promptstyle is iflags.menu_headings (allmain.c:728), whose
    // default is no-color&inverse.
    // end_menu(win, (char *) 0) — no prompt, so no blank + prompt entries.
    const body = items.map((it) => ({ ...it, text: (it.sel ? it.sel + ' - ' : '') + it.text,
                                      sel: it.sel }));
    const flat = promptStr == null ? body : [
        { text: promptStr, ...menuHeadStyle() },
        { text: '' },
        ...body,
    ];
    const lmax = Math.min(52, rows - 1);
    const npages = Math.ceil(flat.length / lmax);
    let maxcol = 0;
    for (const ln of flat) {
        if (ln.text.length + 2 > cols) ln.text = ln.text.slice(0, cols - 2);
        if (ln.text.length + 2 > maxcol) maxcol = ln.text.length + 2;
    }
    // C measures the paging morestr from its widest "(M of M) " form.
    const morelen = npages > 1 ? `(${npages} of ${npages}) `.length : 6;
    if (morelen > maxcol) maxcol = morelen;
    const maxrow = npages > 1 ? lmax + 1 : flat.length + 1;
    const pages = [];
    for (let i = 0; i < flat.length; i += lmax) pages.push(flat.slice(i, i + lmax));
    return { flat, pages, npages, maxrow, fullscreen: maxrow >= rows };
}

// C ref: win/tty/getline.c xwaitforspace() — read until the key is listed in
// `s`; '\n'/'\r' break with morc still 0 and ESC forces morc = '\033'.  Any
// other key is a tty_nhbell() and another read, with no redraw in between (so
// each rejected key is captured showing the unchanged menu).
async function xwaitforspace(s) {
    for (;;) {
        const c = xwaitforspace_note(await nhgetch());
        if (c === 10 || c === 13) return '\0';
        if (c === 27) return '\x1b';
        const ch = String.fromCharCode(c);
        if (s.indexOf(ch) >= 0) return ch;
    }
}

// C ref: win/tty/wintty.c process_menu_window()/tty_select_menu() for one
// PICK_ONE round, through the shared select_command_menu().  Returns the picked
// entry's accelerator (and records its page in m.lastPage), or null when the menu
// was cancelled or committed with nothing selected (C's n == -1 / n == 0, which
// extcmd_via_menu() handles identically).
export async function extcmd_select_menu(m) {
    await menu_page_pending();
    game._pending_message = '';
    // extcmd_end_menu() baked "<accel> - " into the text of every selectable line.
    const entries = m.flat.map((ln) => (ln.sel
        ? { text: ln.text.slice(ln.sel.length + 3),
            item: { value: ln.sel, sel: ln.sel, selected: false, count: -1 } }
        : { text: ln.text, attr: ln.attr, color: ln.color, header: ln.header }));
    const committed = await select_command_menu(entries, { how: PICK_ONE, blankStatus: !!m.statusBlank });
    const at = committed ? entries.findIndex((e) => e.item?.selected) : -1;
    if (at < 0) return null;
    m.lastPage = Math.floor(at / Math.min(52, (game.nhDisplay?.rows ?? 24) - 1));
    return entries[at].item.value;
}

// C ref: cmd.c extcmd_via_menu().
async function extcmd_via_menu() {
    let ret = 0, cbuf = '', matchlevel = 0, biggest = 0, statusBlank = false;
    while (ret === 0) {
        const choices = [];
        for (let i = 0; i < EXTCMDLIST.length; i++) {
            const [txt, flags, desc] = EXTCMDLIST[i];
            if ((flags & (CMD_NOT_AVAILABLE | INTERNALCMD))
                || !(flags & AUTOCOMPLETE)
                || (!isWizard() && (flags & WIZMODECMD))) continue;
            if (!matchlevel
                || txt.slice(0, matchlevel) === cbuf.slice(0, matchlevel)) {
                choices.push(i);
                if (desc.length > biggest) biggest = desc.length;
            }
        }
        const nchoices = choices.length;
        // "if we're down to one, we have our selection"
        if (nchoices <= 1) { ret = nchoices === 1 ? choices[0] : -1; break; }

        // Group the choices by their matchlevel'th character: one line per
        // command while the list is short enough, otherwise one line per
        // accelerator holding "cmd or cmd or cmd" for that letter.
        const width = biggest + 15;             // C: fmtstr = "%-*s"
        const one_per_line = nchoices < ROWNO - 3;
        const items = [];
        let prompt = '', acount = 0, prevaccelerator = '', wastoolong = false;
        for (let i = 0; i < nchoices; i++) {
            const [txt, , desc] = EXTCMDLIST[choices[i]];
            const accelerator = matchlevel < txt.length ? txt[matchlevel] : '';
            if (accelerator !== prevaccelerator || one_per_line) wastoolong = false;
            if (accelerator !== prevaccelerator || one_per_line
                // +4: sizeof " or "; -6: 1 space margin + "%c - " + 1 margin
                || (acount >= 2
                    && prompt.length + 4 + txt.length
                       >= Math.min(QBUFSZ, COLNO - 6))) {
                if (acount) {
                    items.push({ sel: prevaccelerator, text: prompt.padEnd(width) });
                    acount = 0;
                    if (!(accelerator !== prevaccelerator || one_per_line))
                        wastoolong = true;
                }
            }
            prevaccelerator = accelerator;
            if (!acount || one_per_line)
                prompt = (wastoolong ? 'or ' : '') + txt + ' [' + desc + ']';
            else if (acount === 1)
                prompt = (wastoolong ? 'or ' : '')
                    + EXTCMDLIST[choices[i - 1]][0] + ' or ' + txt;
            else
                prompt = prompt + ' or ' + txt;
            ++acount;
        }
        if (acount) items.push({ sel: prevaccelerator, text: prompt.padEnd(width) });

        const m = extcmd_end_menu(items, 'Extended Command: ' + cbuf);
        m.statusBlank = statusBlank;
        // windows.c select_menu() holds gb.bot_disabled across the selection
        // AND the dismissal's docrt().
        const old_bot_disabled = game.bot_disabled;
        game.bot_disabled = true;
        let picked;
        try {
            picked = await extcmd_select_menu(m);
            // destroy_nhwindow() -> erase_menu_or_text(): a full-screen menu
            // docrt()s the map back before the chosen command runs.
            await dismiss_invent_screen();
        } finally {
            game.bot_disabled = old_bot_disabled;
        }
        statusBlank = statusBlank || !!m.fullscreen;   // docorner() of a later overlay doesn't repaint it
        if (picked == null) {
            // C leaves cbuf alone here, so a cancelled sub-menu returns to the
            // top level with its stale text still in the "Extended Command:"
            // prompt; only matchlevel is reset.
            if (matchlevel) { ret = 0; matchlevel = 0; } else ret = -1;
        } else if (matchlevel > QBUFSZ - 2) {
            ret = -1;
        } else {
            cbuf = cbuf.slice(0, matchlevel) + picked;
            matchlevel++;
        }
    }
    // docrt()'s cls() blanked the status window; the next bot() (flush_screen)
    // repaints it, which a command's own getlin prompt does not trigger.
    if (statusBlank) {
        game._statusClsBlank = true;
        game.botlx = true;
        blank_status_rows(game.nhDisplay);
    }
    return ret;
}

// C ref: win/tty/getline.c tty_get_ext_cmd().  Read a full-word extended
// command name with completion, then resolve it to an extcmdlist index via
// an exact (autocomplete-ignoring) match.  Returns the index, or -1.
async function tty_get_ext_cmd() {
    // UNDO.md "Cancelling": the session decides what a cancelled prompt shows.
    if (game.flags?.extmenu) {
        const idx = await extcmd_via_menu();
        if (idx < 0) request_history('cancel', 0);
        return idx;
    }

    let buf = await hooked_tty_getlin('#', ext_cmd_getlin_hook);
    buf = mungspaces(buf);

    if (buf === '' || buf[0] === '\x1b') {
        request_history('cancel', 0);
        return -1;
    }
    // UNDO.md "#undo and #redo": a count is recognized only while undo is on.
    const counted = /^(undo|redo) (\d+)$/.exec(buf);
    if (counted && +counted[2] > 0 && undo_enabled()) {
        request_history(counted[1], +counted[2]);
        return -1;
    }
    const matches = extcmds_match(buf, ECM_IGNOREAC | ECM_EXACTMATCH);
    if (matches.length !== 1) {
        await pline(`#${buf.slice(0, 60)}: unknown extended command.`);
        return -1;
    }
    return matches[0];
}

// C ref: win/tty/topl.c tty_yn_function() — prompt "query [resp] (def) " on
// the top line and read a single allowed key.  `def` is returned for
// space/return; ESC maps to 'q' (if allowed) else 'n' (if allowed) else def.
export async function yn_function(query, resp, def, addcmdq = false) {
    // C ref: win/tty/topl.c tty_yn_function() clean_up:418 — the answered prompt
    // is LEFT on the top line (the addtopl(rtmp) echo is commented out upstream);
    // only gt.toplines' history copy is rewritten.  Routing through display.js
    // y_n() keeps it in game._pending_message so the next frame still shows it.
    // resp == null (free-form prompt): any single key is accepted and returned.
    return await y_n(query, resp, def, addcmdq);
}

// ── individual extended commands ──

// C ref: pray.c doturn() — the #turn command (Knights/Priests; other roles
// fall back to the turn-undead spell).  Was entirely unimplemented: seed4500's
// `#turn` drew none of C's stream (exercise(A_WIS,TRUE) rn2(19) at step 643,
// per-monster iteration cost, nomul(-(5-(ulevel-1)/6)) paralysis spanning turns).
async function doturn() {
    const g = game, u = g.u;
    const roleMnum = g.urole?.mnum ?? -1;
    const PM_CLERIC_ROLE = 6, PM_KNIGHT_ROLE = 4;   // roles[] indices
    if (roleMnum !== PM_CLERIC_ROLE && roleMnum !== PM_KNIGHT_ROLE) {
        // C ref: pray.c doturn():1712 — 3.7 bases this on the spell being IN THE
        // SPELLBOOK (the scan stops at the first NO_SPELL slot), not on knowing
        // it well enough to cast; spelleffects() then applies the usual
        // retention/energy/skill checks.
        const sp = await import('./spell.js');
        const SPE_TURN_UNDEAD = 398;
        for (let i = 0; i < 25; i++) {
            const id = sp.spellid_at(i);
            if (id === 0) break;                       /* NO_SPELL */
            if (id === SPE_TURN_UNDEAD)
                return await sp.spelleffects_ext(SPE_TURN_UNDEAD);
        }
        await pline("You don't know how to turn undead!");
        return 0;
    }

    u.uconduct ||= {};
    u.uconduct.gnostic |= 0; // `undefined++` is NaN, which would stay falsy forever
    if (!u.uconduct.gnostic++)
        livelog_printf(LL_CONDUCT, 'rejected atheism by turning undead');

    // halu_gname(): the hero's god, or a hallucinatory one (display rng).
    const Gname = halu_gname(u?.ualign?.type ?? 0);

    /* [What about needing free hands (does #turn involve any gesturing)?] */
    const { can_chant } = await import('./mondata.js');
    if (!can_chant(null)) {
        /* "evilness": "demons and undead" is too verbose and too precise */
        await pline(`You are ${(u?.uprops?.Strangled | 0) > 0
            ? 'not able to call' : 'incapable of calling'} upon ${Gname} to turn aside evilness.`);
        /* violates agnosticism due to intent; use a move if this is the first
           time agnostic conduct has been broken */
        return (u.uconduct.gnostic === 1) ? 1 : 0;
    }

    // C ref: pray.c doturn(). A lawful or neutral hero in demon, undead or
    // vampshifter form, or one whose god is very angry, is ignored: aggravate()
    // and abuse wisdom, using a move.
    const ydata = u?.Upolyd ? (u.data || null) : null;
    const { is_vampshifter, aggravate, monflee } = await import('./monmove.js');
    if (((u?.ualign?.type ?? 0) !== -1 /* A_CHAOTIC */
         && ((ydata && (is_demon_flag(ydata) || is_undead_flag(ydata)))
             || is_vampshifter({ cham: u?.mcham })))
        || (u?.ugangr | 0) > 6) {
        await pline(`For some reason, ${Gname} seems to ignore you.`);
        aggravate();
        exercise(A_WIS, false);
        return 1;
    }
    const { In_hell } = await import('./dungeon.js');
    if (In_hell(u?.uz)) {
        await update_topl(`Since you are in Gehennom, ${Gname} ${
            Gname === 'Moloch' ? "won't" : "can't"} help you.`);
        aggravate();
        return 1;
    }

    await update_topl(`Calling upon ${Gname}, you chant an arcane formula.`);
    exercise(A_WIS, true);

    // turn_undead_range = (BOLT_LIM + ulevel/5) squared — 8..14 before squaring.
    let range = BOLT_LIM + Math.trunc((u?.ulevel ?? 1) / 5);
    range *= range;
    let msg_cnt = 0;
    const confused = (u?.uprops?.Confusion || 0) > 0;
    const MAXULEV_HALF = Math.trunc(MAXULEV / 2);

    // C ref: iter_mons(maybe_turn_mon_iter) — walks fmon (newest monster first), so the
    // per-monster resist() draws happen in that order.
    const { iter_mons } = await import('./mon.js');
    await iter_mons(async (mtmp) => {
        if (mtmp.mhp != null && mtmp.mhp <= 0) return;
        // "used to use cansee() here but the purpose is to prevent #turn
        // operating through walls, not to require that the hero be able to see"
        if (!couldsee(mtmp.mx, mtmp.my)) return;
        const dx = mtmp.mx - u.ux, dy = mtmp.my - u.uy;
        if (dx * dx + dy * dy > range) return;
        const isUndead = is_undead_flag(mtmp.data);
        const isDemon = is_demon_flag(mtmp.data);
        if (mtmp.mpeaceful) return;
        if (!(isUndead || is_vampshifter(mtmp)
              || (isDemon && (u.ulevel ?? 1) > MAXULEV_HALF))) return;

        mtmp.msleeping = 0;
        if (confused) {
            if (!msg_cnt++) await update_topl('Unfortunately, your voice falters.');
            mtmp.mflee = 0; mtmp.mfrozen = 0; mtmp.mcanmove = 1;
        } else if (!(await resist(mtmp, '\0', 0, 1))) {
            // Class-keyed threshold: zombie 6, mummy 8, wraith 10, vampire 12,
            // ghost 14, lich 16 (C's cascading FALLTHROUGHs).
            const xlev = turn_xlev(mtmp.data?.mcls);
            if (xlev != null && (u.ulevel ?? 1) >= xlev
                && !(await resist(mtmp, '\0', 0, 0))) {
                if ((u.ualign?.type ?? 0) === -1 /* A_CHAOTIC */) {
                    mtmp.mpeaceful = 1;
                    (await import('./makemon.js')).set_malign(mtmp);
                } else {
                    // C: killed(mtmp) destroys the undead outright — uhitm.js's
                    // killed() is the real xkilled() port (js/mon.js has neither
                    // name); its "You destroy the %s!" update_topl() triggers the
                    // mid-xkilled() --More-- against doturn()'s pending
                    // "Calling upon..." line.
                    await killed(mtmp);
                }
            } else {
                // C ref: pray.c:2405 — includes flee feedback and track reset.
                await monflee(mtmp, 0, false, true);
            }
        }
    });

    // C ref: nomul(-(5 - ((u.ulevel - 1) / 6))) — -5 at level 1 up to -1 at 25+.
    const dur = -(5 - Math.trunc(((u?.ulevel ?? 1) - 1) / 6));
    nomul(dur);
    g.multi_reason = 'trying to turn the monsters';
    g.nomovemsg = 'You can move again.';
    return 1;
}

// C ref: pray.c maybe_turn_mon_iter()'s switch — the minimum hero level needed
// to destroy (rather than merely scare) each undead class, built by C's
// cascading FALLTHROUGHs from S_ZOMBIE upward.  monsym.h class indices.
function turn_xlev(mcls) {
    switch (mcls) {
    case 38: return 16;  // S_LICH    (defsym.h MONSYM(38, 'L', ...))
    case 54: return 14;  // S_GHOST   (MONSYM(54, ' ', ...))
    case 48: return 12;  // S_VAMPIRE (MONSYM(48, 'V', ...))
    case 49: return 10;  // S_WRAITH  (MONSYM(49, 'W', ...))
    case 39: return 8;   // S_MUMMY   (MONSYM(39, 'M', ...))
    case 52: return 6;   // S_ZOMBIE  (MONSYM(52, 'Z', ...))
    default: return null; /* C's `default: monflee()` arm */
    }
}

// C ref: apply.c dojump()/jump(). The recorded knight (innate Jumping) reaches
// "Where do you want to jump?" then getpos() targeting; a pick is validated
// with is_valid_jump_pos(showmsg=TRUE) (fail -> message, no time, ECMD_FAIL); a
// valid non-self target hurtles the hero (teleds), rolls morehungry(rnd(25)),
// and costs a turn (ECMD_TIME).
// C ref: youprop.h Jumping == (HJumping || EJumping).
function Jumping() {
    return !!(game.u?.uprops?.HJumping || worn_extrinsic(JUMPING));
}

async function dojump() {
    /* Physical jump */
    return await jump(0);
}

// C ref: apply.c jump(magic) — magic 0 = physical, otherwise the skill level
// of the jumping spell.  Returns 1 (ECMD_TIME) when a turn passes, else 0.
export async function jump(magic) {
    // C ref: apply.c jump():1990 — attempt the "jumping" spell if the hero has
    // no innate jumping ability.
    if (!magic && !Jumping()) {
        const { known_spell, spe_Fresh, spelleffects_ext } = await import('./spell.js');
        const SPE_JUMPING = 404;
        if (known_spell(SPE_JUMPING) >= spe_Fresh)
            return await spelleffects_ext(SPE_JUMPING);
    }
    // C ref: apply.c jump():1994-2057 — one else-if chain, in this order.
    const u0 = game.u;
    const { youmonst_data } = await import('./invent.js');
    const { Levitation_fu } = await import('./trap.js');
    const { legs_in_no_shape } = await import('./do.js');
    const { set_ustuck } = await import('./mon.js');
    const slithy = (ptr) => (mflags1_of(ptr) & M1_SLITHY) !== 0;
    if (!magic && (nolimbs(youmonst_data()) || slithy(youmonst_data()))) {
        /* normally (nolimbs || slithy) implies !Jumping,
           but that isn't necessarily the case for knights */
        await pline("You can't jump; you have no legs!");
        return 0;                                      // ECMD_OK
    } else if (!magic && !Jumping()) {
        await pline("You can't jump very far.");
        return 0;                                      // ECMD_OK
    /* if steed is immobile, can't do physical jump but can do spell one */
    } else if (!magic && u0?.usteed && await stucksteed(false)) {
        /* stucksteed gave "<steed> won't move" message */
        return 0;
    } else if (u0?.uswallow) {
        if (magic) { await pline('You bounce around a little.'); return 1; }
        await pline("You've got to be kidding!");
        return 0;
    } else if (u0?.uinwater) {
        if (magic) { await pline('You swish around a little.'); return 1; }
        await pline('This calls for swimming, not jumping!');
        return 0;
    } else if (u0?.ustuck) {
        const { Conflict } = await import('./monmove.js');
        if (u0.ustuck.mtame && !Conflict() && !u0.ustuck.mconf) {
            const mtmp = u0.ustuck;
            set_ustuck(null);
            await pline(`You pull free from ${mon_nam(mtmp)}.`);
            return 1;
        }
        if (magic) {
            await pline(`You writhe a little in the grasp of ${mon_nam(u0.ustuck)}!`);
            return 1;
        }
        await pline(`You cannot escape from ${mon_nam(u0.ustuck)}!`);
        return 0;
    } else if (Levitation_fu() || Is_airlevel(u0?.uz) || Is_waterlevel(u0?.uz)) {
        if (magic) { await pline('You flail around a little.'); return 1; }
        await pline("You don't have enough traction to jump.");
        return 0;
    } else if (!magic && near_capacity() > UNENCUMBERED) {
        await pline('You are carrying too much to jump!');
        return 0;
    } else if (!magic && ((u0?.uhunger ?? 900) <= 100
                          || acurr_eff(A_STR) < 6)) {
        // C ref: apply.c:2047-2049.  This is after the encumbrance gate and
        // before getpos(), so an exhausted knight must not consume target keys.
        await pline('You lack the strength to jump!');
        return 0;
    } else if (!magic && ((u0?.HWounded_legs || 0) || (u0?.EWounded_legs || 0))) {
        await legs_in_no_shape('jumping', !!u0?.usteed);
        return 0;
    } else if (u0?.usteed && u0.utrap) {
        await pline(`${Monnam(u0.usteed)} is stuck in a trap.`);
        return 0;
    }
    // C ref: apply.c jump():  pline("Where do you want to jump?"); cc = <u>;
    // getpos_sethilite(...); getpos(&cc, TRUE, "the desired position").
    // C places the cursor on the hero (curs WIN_MAP) and flush_screen()s with
    // the prompt before getpos()'s first readchar blocks.  There is NO --More--:
    // handle_tip(TIP_GETPOS) only fires a (no-op) Lua hook, it does not page.
    const u = game.u;
    await pline('Where do you want to jump?');
    // C ref: apply.c jump() sets gj.jumping_is_magic BEFORE getpos_sethilite(), so
    // the valid-position set the opening flush redraws already reflects `magic`.
    set_jumping_is_magic(magic);
    const { getpos_sethilite } = await import('./getpos.js');
    getpos_sethilite(display_jump_positions, get_valid_jump_position);
    // C ref: getpos() -> handle_tip(TIP_GETPOS): the FIRST getpos() use shows a
    // tty NHW_TEXT tip window, which pages the pending message first (a trailing
    // --More--) then renders the tip text via getpos_tip(); every later use
    // suppresses both (no --More--, no tip text — cursor goes straight to the
    // hero).  Gated here with the TIP_GETPOS flag (1<<4) so only the first
    // #jump pages the prompt.
    const TIP_GETPOS = 1 << 3; /* 1 << const.js TIP_GETPOS */
    const tipPending = !!game.flags?.tips && !((game.context?.tips || 0) & TIP_GETPOS);
    if (tipPending) {
        await topl_more();
    } else {
        await getpos_render('Where do you want to jump?', u.ux, u.uy);
        // C's pline() left toplin == NEED_MORE, so getpos()'s "(For
        // instructions type a '?')" MERGES onto this line (see dotravel()).
        game._toplin = 1; // TOPLIN_NEED_MORE
        // C ref: getpos.c getpos() opening `curs(WIN_MAP,u.ux,u.uy);
        // flush_screen(0)`. jump()'s getpos_sethilite() marks every valid jump
        // position gnew (selection_force_newsyms -> newsym_force); the opening
        // flush redraws those cells, leaving the cursor one past the last
        // (row-major) one rather than on the hero.  Reproduce that first-frame
        // placement (later frames track <cx,cy>).
        const hc = jump_hilite_first_cursor();
        if (hc) { const disp = game.nhDisplay; if (disp?.setCursor) disp.setCursor(hc[0], hc[1]); }
    }
    // getpos with force=TRUE (jump/teleport targeting): unknown keys keep the
    // loop alive, the '(invalid target)' suffix uses get_valid_jump_position.
    const cc = await getpos('the desired position', u.ux, u.uy,
                            get_valid_jump_position, /*force=*/true,
                            /*verbose=*/game.flags?.verbose !== false,
                            false, false, display_jump_positions);
    if (!cc) {
        // apply.c jump() `return ECMD_CANCEL; /* user pressed ESC */`: for #jump rhack()
        // runs reset_cmd_vars(TRUE), clearing CQ_REPEAT (a following ^A has nothing to repeat).
        if (!magic) game.context._getobj_cancelled = true;
        return 0;
    }

    // is_valid_jump_pos(showmsg=TRUE): emits "Illegal move!" / "Too far!" /
    // "There is an obstacle preventing that jump." on failure -> ECMD_FAIL.
    // For #jump that is rhack()'s result, which runs reset_cmd_vars(TRUE)
    // (CQ_REPEAT cleared); the jumping spell consumes it in spelleffects().
    if (!(await is_valid_jump_pos(cc.x, cc.y, /*showmsg=*/true, magic))) {
        if (!magic) game.context._getobj_cancelled = true;
        return 0;
    }
    if (u.usteed && u.ux === cc.x && u.uy === cc.y) {
        const { YMonnam } = await import('./do_name.js');
        await pline(`${YMonnam(u.usteed)} isn't capable of jumping in place.`);
        if (!magic) game.context._getobj_cancelled = true;
        return 0;                                      // ECMD_FAIL
    }
    let wastrapped = false;
    if (u.utrap) {
        wastrapped = true;
        const T = await import('./trap.js');
        switch (u.utraptype) {
        case TT_BEARTRAP: {
            const side = rn2(3) ? LEFT_SIDE : RIGHT_SIDE;
            await pline('You rip yourself free of the bear trap!  Ouch!');
            const { Maybe_Half_Phys, losehp } = await import('./zap.js');
            await losehp(Maybe_Half_Phys(rnd(10)), 'jumping out of a bear trap', KILLED_BY);
            await T.set_wounded_legs(side, rn1(1000, 500));
            break;
        }
        case TT_PIT:
            await pline('You leap from the pit!');
            break;
        case TT_WEB:
            await pline('You tear the web apart as you pull yourself free!');
            T.deltrap(T.t_at(u.ux, u.uy));
            break;
        case TT_LAVA: {
            const { hliquid } = await import('./do_name.js');
            await pline(`You pull yourself above the ${hliquid('lava')}!`);
            cc.x = u.ux; cc.y = u.uy; /* take u_at() 'if' below */
            break;
        }
        case TT_BURIEDBALL:
        case TT_INFLOOR: {
            const { makeplural } = await import('./plural.js');
            const { body_part } = await import('./invent.js');
            await pline(`You strain your ${makeplural(body_part(LEG))}, but you're still ${
                u.utraptype === TT_INFLOOR ? 'stuck in the floor'
                    : 'attached to the buried ball'}.`);
            await T.set_wounded_legs(LEFT_SIDE, rn1(10, 11));
            await T.set_wounded_legs(RIGHT_SIDE, rn1(10, 11));
            return 1;                                  // ECMD_TIME
        }
        default:
            await (await import('./display.js')).impossible(`Jumping out of strange trap (${u.utraptype})?`);
            break;
        }
        /* if we reach here, hero is no longer trapped */
        await T.reset_utrap(true);
    }
    // jumping on hero's same spot doesn't use walk_path() and isn't allowed
    // when riding (handled above)
    if (cc.x === u.ux && cc.y === u.uy) {
        /* escaping from a trap takes precedence over jumping in place */
        if (wastrapped) {
            const { morehungry } = await import('./eat.js');
            await morehungry(rnd(10));
            return 1;
        }
        /* jumping in place on a trap will trigger it */
        const { t_at, dotrap, Flying_fu } = await import('./trap.js');
        const t = t_at(cc.x, cc.y);
        if (t) {
            await pline(`You jump up and ${!Flying_fu() ? 'come' : 'fly'} back down.`);
            await dotrap(t, FORCETRAP | TOOKPLUNGE);
            return 1;
        }
        /* jumping in place takes no time and doesn't exercise anything */
        await pline(Hallucination_u() ? 'You hop up and down a bit.' : 'You decide not to jump after all.');
        return 0;
    }
    // Perform the jump: walk_path/hurtle (RNG-inert over open floor) then
    // teleds(cc) relocates the hero; morehungry(rnd(25)) is then rolled.
    await jump_landing(cc.x, cc.y);
    return 1; // ECMD_TIME — the move loop advances a turn (monsters move).
}

// C ref: wizcmds.c wiz_level_change(): getlin a target level, then drive
// pluslvl()/losexp() to reach it.  Each level gain prints "You feel more
// experienced."+"Welcome to experience level N." (plus adjabil messages);
// the topline accumulates two per line, --More--ing via update_topl when full.
// pluslvl/losexp roll the per-level newhp()/newpw() RNG.
async function wiz_level_change() {
    const buf = mungspaces(await getlin_top('To what experience level do you want to be set?'));
    /* sscanf(buf, "%d%c") must convert exactly the %d: ESC, empty, text or trailing junk -> Never_mind */
    const m = (buf === '' || buf[0] === '\x1b') ? null : buf.match(/^([+-]?\d+)$/);
    if (!m) { await pline('Never mind.'); return 0; }
    let newlevel = parseInt(m[1], 10);
    const u = game.u;

    // Reset the topline-accumulation state for this command (toplin starts
    // empty: the first message replaces the line without a --More--).
    game._toplin = 0;

    if (newlevel === (u.ulevel || 0)) {
        await pline('You are already that experienced.');
    } else if (newlevel < (u.ulevel || 0)) {
        if ((u.ulevel || 0) === 1) {
            await pline('You are already as inexperienced as you can get.');
            return 0;
        }
        if (newlevel < 1) newlevel = 1;
        while ((u.ulevel || 0) > newlevel)
            await losexp('#levelchange', update_topl);
    } else {
        if ((u.ulevel || 0) >= MAXULEV) {
            await pline('You are already as experienced as you can get.');
            return 0;
        }
        if (newlevel > MAXULEV) newlevel = MAXULEV;
        while ((u.ulevel || 0) < newlevel)
            await pluslvl(false, update_topl);
    }
    u.ulevelmax = u.ulevel;
    return 0;
}

// C ref: pray.c dopray().  ParanoidPray is on by default, so confirm first; the
// full prayer resolution (can_pray + nomul(-3) occupation + prayer_done) lives
// in pray.js, which drives the input-free occupation turns itself.
async function dopray() {
    return await pray_dopray();
}

// C ref: sounds.c dochat() — the #chat command.  Starter heroes can speak and
// never stand on shop merchandise, so the modelled path is getdir("Talk to
// whom?...") then, for an adjacent square, talk to a monster (domonnoise) /
// statue / wall / empty air.  getdir draws no RNG; domonnoise() costs a turn
// (ECMD_TIME) only when it talks to a real monster.
async function dochat() {
    const u = game.u;
    // C ref: sounds.c:1263 dochat(): is_silent(youmonst.data) (MS_SILENT == 0).
    {
        const { youmonst_data } = await import('./invent.js');
        const { msound_of } = await import('./monflags_data.js');
        const ydat = youmonst_data();
        if ((msound_of(ydat) | 0) === 0) {
            const { mon_pmname } = await import('./uhitm.js');
            const { an } = await import('./hacklib.js');
            await pline(`As ${an(mon_pmname({ data: ydat, female: !!game.flags?.female }))}, you cannot speak.`);
            return 0;
        }
    }
    // C ref: sounds.c dochat():1889 — u.uswallow / Underwater short-circuits.
    if (u.uswallow) {
        await pline("They won't hear you out there.");
        return 0;
    }
    if (u.uprops?.Strangled) {
        await pline("You can't speak.  You're choking!");
        return 0;
    }
    if (u.uinwater) {
        await pline('Your speech is unintelligible underwater.');
        return 0;
    }
    // C ref: sounds.c dochat():1912 — `if (!Deaf && !Blind && (otmp =
    // shop_object(u.ux, u.uy)) != 0) { price_quote(otmp); return ECMD_TIME; }`.
    // Standing on shop merchandise makes the shopkeeper quote the price INSTEAD
    // of asking for a direction, and it costs a turn.  shop_object() already
    // screens for "inside a shop, shopkeeper present, not angry, not asleep,
    // not mute, and something here other than gold".
    if (!Deaf_hero_chat() && !Blind()) {
        const { shop_object, price_quote } = await import('./shk.js');
        const otmp = shop_object(u.ux, u.uy);
        if (otmp) {
            await price_quote(otmp);
            return 1; /* ECMD_TIME */
        }
    }
    const { getdir } = await import('./cmd.js');
    const dir = await getdir('Talk to whom? (in what direction)');
    if (!dir) {
        /* C ref: sounds.c dochat() `return ECMD_CANCEL` -> rhack() reset_cmd_vars(TRUE) clears CQ_REPEAT */
        game.context._getobj_cancelled = true;
        return 0;
    }
    u.dx = dir.dx; u.dy = dir.dy; u.dz = dir.dz || 0;

    // C ref: sounds.c dochat():1925 — chatting DOWN while riding talks to the
    // steed (ECMD_TIME), it does not fall through to "won't hear you down
    // there".  A knight on his pony is the common case.
    if (u.usteed && u.dz > 0) {
        if (mon_helpless(u.usteed)) {
            await update_topl(`${Monnam(u.usteed)} seems not to notice you.`);
            return 1;
        }
        return await domonnoise(u.usteed);
    }

    // talking up/down (no steed) — "They won't hear you up/down there." (no turn)
    if (u.dz) {
        await update_topl(`They won't hear you ${u.dz < 0 ? 'up' : 'down'} there.`);
        return 0;
    }
    // talking to yourself.
    if (u.dx === 0 && u.dy === 0) {
        await update_topl('Talking to yourself is a bad habit for a dungeoneer.');
        return 0;
    }

    const tx = u.ux + u.dx, ty = u.uy + u.dy;
    if (!isok(tx, ty)) return 0;

    let mtmp = m_at(tx, ty);
    if (!mtmp || mtmp.mundetected) {
        // statue / wall talk: a STATUE on the floor, or a wall/SDOOR.
        const otmp = vobj_at(tx, ty);
        if (otmp && otmp.otyp === STATUE) {
            // C guards the message with !Blind; a hallucinating hero sees a
            // rndmonnam() (display rng) instead of "statue".
            if (!Blind())
                await update_topl(`The ${Hallucination_u() ? rndmonnam().name : 'statue'} seems not to notice you.`);
            return 0;
        }
        const tgt = game.level?.at(tx, ty);
        if (!Deaf_hero_chat() && tgt && (IS_WALL(tgt.typ) || tgt.typ === SDOOR)) {
            // when blind, you can only talk to a wall if it has already been
            // mapped as a wall
            if (Blind() && !IS_WALL(game.lastseentyp?.[tx]?.[ty] ?? 0)) {
                /* no message */
            } else if (!game.u?.uhallu) {
                await update_topl("It's like talking to a wall.");
            } else {
                // C ref: sounds.c dochat() — rn2(10) over an 8-entry table, so
                // the last entry is 3x as likely; the draw happens regardless.
                let idx = rn2(10);
                if (idx >= WALLTALK.length) idx = WALLTALK.length - 1;
                await update_topl(`The wall ${WALLTALK[idx]}`);
            }
            return 0;
        }
    }

    // C ref: sounds.c dochat():2004 — a mimic posing as furniture or an object
    // is not chatted with at all (it stays hidden).
    if (!mtmp || mtmp.mundetected
        || M_AP_TYPE(mtmp) === M_AP_FURNITURE || M_AP_TYPE(mtmp) === M_AP_OBJECT)
        return 0;

    // sleeping / immobilised non-priest monsters won't talk.  C uses
    // helpless(mon) = msleeping || !mcanmove; mfrozen alone misses a monster
    // paralysed or otherwise held with mcanmove clear.
    if (mon_helpless(mtmp) && !mtmp.ispriest) {
        if (canspotmon(mtmp))
            await update_topl(`${Monnam(mtmp)} seems not to notice you.`);
        return 0;
    }
    // C ref: sounds.c:1389 dochat() — prod it into action.
    mtmp.mstrategy = (mtmp.mstrategy ?? 0) & ~STRAT_WAITMASK;

    // a tame pet that is busy eating just makes eating noises (no turn).
    if (!Deaf_hero_chat() && mtmp.mtame && mtmp.meating) {
        if (!canspotmon(mtmp)) map_invisible(mtmp.mx, mtmp.my);
        await update_topl(`${Monnam(mtmp)} is eating noisily.`);
        return 0;
    }
    if (Deaf_hero_chat()) {
        const spot = canspotmon(mtmp);
        await update_topl(`Any response${spot ? ' from ' : ''}${spot ? mon_nam(mtmp) : ''} `
                          + `${humanoid_hero() ? 'falls on deaf ears' : 'is inaudible'}.`);
        return 0;
    }
    if (await (await import('./extensions.js')).extensionMonsterEvent('chat', mtmp) === true) return 1;
    return await domonnoise(mtmp);
}

// C ref: sounds.c dochat() walltalk[] — the hallucinatory wall responses.
const WALLTALK = [
    'gripes about its job.',
    'tells you a funny joke!',
    'insults your heritage!',
    'chuckles.',
    'guffaws merrily!',
    'deprecates your exploration efforts.',
    'suggests a stint of rehab...',
    "doesn't seem to be interested.",
];

// C ref: monst.h helpless(mon) — msleeping || !mcanmove.  mfrozen alone (what
// this used to test) misses every other source of !mcanmove.
function mon_helpless(mon) { return !!(mon && (mon.msleeping || !mon.mcanmove)); }
// C ref: youprop.h Deaf — same accessor sounds.js/mon.js already use.
function Deaf_hero_chat() { return Deaf_hero(); }
// C ref: mondata.h humanoid(ptr) — M1_HUMANOID, for the hero's current form.
function humanoid_hero() {
    // u.umonnum is the ROLE number unless Upolyd (see polyself.js:353), so the
    // mons[] lookup is only valid while polymorphed; every role's player monster
    // is M1_HUMANOID.
    const u = game.u;
    if (!u?.Upolyd) return true;
    const ptr = monster_by_pmidx(u.umonnum);
    return ptr ? humanoid(ptr) : true;
}

// ── getlin (plain top-line line input, no completion) ──
// C ref: win/tty/getline.c tty_getlin().
async function getlin_top(query) {
    return await hooked_tty_getlin(query, null);
}

// ── #wizwish (wizcmds.c wiz_wish -> zap.c makewish) ──
//
// C ref: wizcmds.c:32 wiz_wish() sets flags.verbose=FALSE (suppressing "You may
// wish for an object.") then calls makewish() (zap.c:6314): prompts "For what
// do you wish?", parses with readobjnam(), creates+holds the object, then rolls
// u.ublesscnt += rn1(100, 50) (recorded as rn2(100) @ makewish(zap.c:6421)).
// readobjnam()'s own draw is rn2(maxprob) @ rnd_otyp_by_namedesc, plus
// rn2(nartifact_exist()) for an artifact wish; mksobj() supplies creation RNG.
const MAXWISHTRY = 5;
// Exported so cmd.js can bind the C('w') keymap entry (cmd.c:2000-2001) in
// addition to the '#wizwish' extended command both route here.
export async function wiz_wish() {
    if (!isWizard()) return 0;
    // C ref: wizcmds.c:33-39 — wiz_wish() saves flags.verbose, clears it for
    // the duration of makewish(), then restores it.  Besides suppressing the
    // "You may wish for an object." line (which makewish() itself prints under
    // flags.verbose), this silences every other verbose-gated message the wish
    // reaches, most visibly xprname()'s " (<N> in total)." suffix when the
    // wished stack merges into one already carried (invent.c prinv/xprname).
    const flags = (game.flags ||= {});
    const save_verbose = flags.verbose;
    flags.verbose = false;
    try {
        await makewish();
    } finally {
        flags.verbose = save_verbose;
    }
    // C ref: wizcmds.c:40 — wiz_wish() calls encumber_msg() itself right after
    // makewish() returns.  The wish costs no game time, so the moveloop's own
    // encumber_msg() (allmain.c:208, inside `if (context.move)`) never runs for
    // it; without this call, a wish crossing a capacity threshold would defer
    // its load message to whichever later command finally consumes a move.
    await encumber_msg();
    // C ref: wizcmds.c:43 returns ECMD_OK, so cmd.c:3814-3815 resets
    // command state. Capture multi here, before deferred level-arrival
    // effects can install a new paralysis after the command has returned.
    // A negative multi also clears the command recorded later by rhack().
    if (game.multi < 0) game.context._getobj_cancelled = true;
    const { reset_cmd_vars } = await import('./cmd.js');
    reset_cmd_vars(game.multi < 0);
    return 0;
}

// Exported for zap.js's WAN_WISHING zap, potion.js's djinni and allmain.js's
// Amulet wish, which all reach the same C function.
// C ref: zap.c:6314 makewish().
export async function makewish() {
    const u = game.u || {};
    const uc = (u.uconduct ||= {});
    const oldwisharti = uc.wisharti || 0;
    const cmdassist = game.iflags?.cmdassist !== false;   /* C default on */
    let tries = 0;
    let r = null, bufcpy = '';

    (game.context ||= {}).resume_wish = 0;
    if (game.flags?.verbose !== false)
        await pline('You may wish for an object.');
    for (;;) {
        const prompt = (cmdassist && tries > 0)
            ? 'For what do you wish (enter \'help\' for assistance)?'
            : 'For what do you wish?';
        let buf;
        if (game.iflags?.menu_requested && wish_history_first() && tries === 0) {
            /* zap.c:6334 — the 'm' prefix shows the menu of previous wishes */
            const picked = { value: '' };
            await wish_history_menu(picked);
            buf = mungspaces(picked.value);
        } else {
            buf = mungspaces(await getlin_top(prompt));
        }
        /* zap.c:6339 — a getlin ended by EOF (byte 0xff from pgetchar(), see
           hooked_tty_getlin) leaves iflags.term_gone set for good: the wish is
           deferred to moveloop_core(), which re-enters makewish() every turn. */
        if (game.iflags?.term_gone) {
            if (!game.iflags.debug_fuzzer) game.context.resume_wish = 1;
            return;
        }
        if (buf.length && buf[0] === '\x1b') {
            buf = '';
        } else if (strcmpi_eq(buf, 'help')) {
            await wishcmdassist(MAXWISHTRY - tries);
            continue;
        }
        bufcpy = buf;
        r = readobjnam(buf);
        if (!r || r.kind == null) {
            await pline('Nothing fitting that description exists in the game.');
            if (++tries < MAXWISHTRY) continue;
            await pline("That's enough tries!");
            r = readobjnam(null);
            if (!r || r.kind !== 'obj') return; /* for safety; should never happen */
        } else if (r.kind === 'nothing') {
            /* explicitly wished for "nothing", presumably attempting
               to retain wishless conduct */
            livelog_printf(LL_WISH, 'declined to make a wish');
            return;
        } else if (r.kind === 'hands') {
            // C ref: zap.c makewish() `else if (otmp == &hands_obj)` — a
            // wizard-mode trap/terrain wish or a denied artifact: no object,
            // so no hold and no ublesscnt bump.  readobjnam() is synchronous,
            // so its pline()s come back as a list.
            for (const m of r.messages || [])
                if (typeof m === 'function') await m(); /* deferred effect (pooleffects) */
                else await pline(m);
            wish_history_add(bufcpy);
            return;
        }
        break;
    }
    wish_history_add(bufcpy);
    const otmp = r.obj;

    // The two readobjnam() steps that need input or async work here; both
    // are RNG-free and silent, so performing them right after the parse keeps
    // C's message and RNG order.
    // C ref: objnam.c:5062-5066 — y_n("Override glob weight limit?").
    if (r.globweight && await y_n('Override glob weight limit?') === 'y')
        otmp.owt = r.globweight.base_owt * r.globweight.cnt;
    // C ref: objnam.c:5086-5092 — a wished-for lit light source is placed on
    // the hero's square so begin_burn() can attach its light source and burn
    // timer, then extracted again for the caller.
    if (r.lightit) {
        place_object(otmp, u.ux, u.uy);
        await begin_burn(otmp, false);
        obj_extract_self(otmp);
    }

    if (otmp.oartifact) {
        /* update artifact bookkeeping; doesn't produce a livelog event */
        artifact_origin(otmp, ONAME_WISH | ONAME_KNOW_ARTI);
    }

    // C ref: zap.c makewish() — the wish is chronicled BEFORE the object is
    // held: request echoed verbatim, result rendered by doname() (an unheld,
    // letter-less object).  uhis() is genders[flags.female].his (you.h).
    {
        const maybe_LL_arti = (oldwisharti < (uc.wisharti || 0)) ? LL_ARTIFACT : 0;
        const wish = `"${bufcpy}", got "${obj_doname(otmp)}"`;
        const uhis = game.flags?.female ? 'her' : 'his';
        if (!(uc.wishes || 0))
            livelog_printf(LL_CONDUCT | LL_WISH | maybe_LL_arti,
                           `made ${uhis} first wish - ${wish}`);
        else if (!oldwisharti && uc.wisharti)
            livelog_printf(LL_CONDUCT | LL_WISH | LL_ARTIFACT,
                           `made ${uhis} first artifact wish - ${wish}`);
        else
            livelog_printf(LL_WISH | maybe_LL_arti, `wished for ${wish}`);
        uc.wishes = (uc.wishes || 0) + 1;
    }

    // readobjnam() already set otmp.wishedfor for an unsafe corpse (C does it
    // here; the result is the same since nothing in between reads it).
    const airlevel = Is_airlevel(u.uz);
    const corpse_wished = otmp.otyp === CORPSE && !!otmp.wishedfor;
    const verb = (airlevel || u.uinwater) ? 'slip'
        : corpse_wished ? 'materialize' : 'drop';
    const typ = game.level?.at(u.ux, u.uy)?.typ;
    const oops_msg = u.uswallow ? 'Oops!  %s out of your reach!'
        : (airlevel || Is_waterlevel(u.uz) || typ == null
           || typ < IRONBARS || typ >= ICE)
            ? 'Oops!  %s away from you!'
            : !corpse_wished ? 'Oops!  %s to the floor!'
                : 'Careful! %s on the floor!';
    /* The(aobjnam()) is safe since otmp is unidentified -dlc */
    let bp = cxname(otmp);
    if ((otmp.quan ?? 1) !== 1) bp = `${otmp.quan} ${bp}`;
    bp = `${bp} ${otense(otmp, verb)}`;
    await hold_another_object(otmp, oops_msg, The(bp), null);

    if (game.u) game.u.ublesscnt = (game.u.ublesscnt || 0) + rn1(100, 50);
    else rn1(100, 50); /* the gods take notice */
}

function strcmpi_eq(a, b) { return String(a).toLowerCase() === String(b).toLowerCase(); }

// ── #wizgenesis / ^G (wizcmds.c wiz_genesis -> read.c create_particular) ──
//
// C ref: wizcmds.c:203 wiz_genesis() — create_particular() (read.js owns the
// getlin loop, parse and creation; create_critters() shares it).
export async function wiz_genesis() {
    if (!isWizard()) return 0;
    const { create_particular } = await import('./read.js');
    const iflags = (game.iflags ||= {});
    const mongen_saved = iflags.debug_mongen;
    iflags.debug_mongen = false;
    await create_particular();
    iflags.debug_mongen = mongen_saved;
    return 0;
}

// ── #polyself (wizcmds.c wiz_polyself -> polyself.c polyself(POLY_CONTROLLED)) ──
//
// C ref: wizcmds.c:568 wiz_polyself() — the whole body is polyself(POLY_CONTROLLED).
// This used to be a hand-rolled getlin loop here, diverging from polyself.c: it
// resolved names via bare exact-match name_to_pmidx() only, skipping the
// is_placeholder() orc/elf/giant substitution and mkclass_poly()'s by-class
// path, never printed "That's enough tries!", and never reverted a poly'd
// wizard who named their own role.  js/polyself.js's polyself() is the
// faithful port; delegate to it instead.
export async function wiz_polyself() {
    if (!isWizard()) return 0;
    const { polyself } = await import('./polyself.js');
    await polyself(POLY_CONTROLLED);
    // C ref: wizcmds.c:571 returns ECMD_OK -> cmd.c:3814 reset_cmd_vars()
    // (see wiz_wish above).
    const { reset_cmd_vars } = await import('./cmd.js');
    reset_cmd_vars(false);
    return 0;
}

// ── #name / #call (do_name.c docallcmd) ──
//
// Builds the "What do you want to name?" PICK_ONE menu as a tty corner-overlay
// NHW_MENU, then dispatches the chosen sub-action (unmodelled ones are no-ops).
// C ref: do_name.c docallcmd + win/tty/wintty.c tty_display_nhwindow
// (H2344_BROKEN corner-menu offx) + process_menu_window item/morestr layout.

// C ref: dungeon.c query_annotation(lev) — ask the user to annotate level lev
// (null = the current level).  The annotation text lives in
// game._level_annotations["dnum:dlevel"] (this port's mapseen->custom);
// EDIT_GETLIN is not defined in the recorder build.
async function query_annotation(lev) {
    const uz = game.u?.uz || { dnum: 0, dlevel: 1 };
    const target = lev || uz;
    const annotations = game._level_annotations || (game._level_annotations = {});
    const key = `${target.dnum}:${target.dlevel}`;
    const current = annotations[key] || '';
    let query;
    if (current) {
        query = `Replace annotation "${current.slice(0, 30)}${current.length > 30 ? '...' : ''}" with?`;
    } else {
        let lbuf; /* level description */
        if (!lev || (lev.dnum === uz.dnum && lev.dlevel === uz.dlevel)) {
            lbuf = 'this dungeon level';
        } else {
            const dflgs = (lev.dnum === uz.dnum) ? 0 : 2;
            const { describe_level } = await import('./botl.js');
            const out = { buf: '' };
            game.u.uz = lev;
            describe_level(out, dflgs);
            game.u.uz = uz;
            lbuf = out.buf.replace('Dlvl:', 'level ').replace(/^[ \t]+|[ \t]+$/g, '');
        }
        query = `What do you want to call ${lbuf}?`;
    }
    const raw = await hooked_tty_getlin(query, null);
    game._pending_message = '';
    if (!raw || raw === '\x1b') return;
    const annotation = mungspaces(raw);
    if (annotation) annotations[key] = annotation;
    else delete annotations[key];
}

// C ref: dungeon.c donamelevel() — the #annotate command; with the 'm' prefix
// it is #overview's selectable menu instead.
async function donamelevel() {
    if (game.iflags?.menu_requested)
        return await dooverview();
    await query_annotation(null);
    return 0;
}

// C ref: do_name.c docallcmd.  Present the name/call menu, read a single
// PICK_ONE selection (ESC/space cancels), then dispatch the sub-action.
export async function docallcmd() {
    // C ref: do_name.c:511 `if ((cmdq = cmdq_pop()) != 0) { ch = cq.key (KEY) else
    // cmdq_clear(CQ_CANNED); goto docallcmd; }` -- a queued answer (herecmdmenu /
    // itemactions push 'm', 'i', 'o') skips the menu; a non-key entry leaves ch 0.
    let ch;
    const queued = await (async () => {
        const { cmdq_pop, cmdq_clear } = await import('./invent.js');
        const { CQ_CANNED, CQ_REPEAT, CMDQ_KEY } = await import('./const.js');
        const cq = cmdq_pop(game.in_doagain ? CQ_REPEAT : CQ_CANNED);
        if (!cq) return false;
        if (cq.typ === CMDQ_KEY) ch = typeof cq.key === 'number' ? String.fromCharCode(cq.key) : cq.key;
        else { cmdq_clear(CQ_CANNED); ch = 'q'; }
        return true;
    })();
    if (!queued) {
    const abc = !!game.flags?.lootabc;
    // C: inventory branches are only present when the pack is non-empty.
    const haveInvent = (game.invent || game.gi?.invent || []).length > 0;
    const items = [{ ch: 'm', desc: 'a monster' }];
    if (haveInvent) {
        items.push({ ch: 'i', desc: 'a particular object in inventory' });
        items.push({ ch: 'o', desc: 'the type of an object in inventory' });
    }
    items.push({ ch: 'f', desc: 'the type of an object upon the floor' });
    items.push({ ch: 'd', desc: 'the type of an object on discoveries list' });
    items.push({ ch: 'a', desc: 'record an annotation for the current level' });

    const groups = { m: 'C', i: 'y', o: 'n', f: ',', d: '\\', a: 'l' };
    const entries = [
        { text: 'What do you want to name?', ...menuHeadStyle() },
        { text: '' },
        ...items.map(it => ({
            text: it.desc,
            item: { value: it.ch, sel: abc ? undefined : it.ch, gsel: groups[it.ch] },
        })),
    ];
    /* windows.c select_menu() holds gb.bot_disabled across the selection AND the
       dismissal, so a status window an earlier menu's docrt() blanked stays blank */
    const old_bot_disabled = game.bot_disabled;
    game.bot_disabled = true;
    try {
        const committed = await select_command_menu(entries, { how: PICK_ONE });
        ch = committed ? entries.find(entry => entry.item?.selected)?.item.value : 'q';
        await dismiss_invent_screen();
    } finally { game.bot_disabled = old_bot_disabled; }
    }
    switch (ch) {
    case 'q':
    default:
        break;
    case 'm': // name a visible monster
        await do_mgivenname();
        break;
    case 'f': // name a type of object on the floor
        await namefloorobj();
        break;
    case 'd': // rename a discovered type
        await rename_disco();
        break;
    case 'i': // name an individual object (do_oname)
        await name_inventory_object();
        break;
    case 'o': // name a type of object (docall)
        await call_inventory_object();
        break;
    case 'a': // annotate the level (donamelevel)
        await donamelevel();
        break;
    }
    return 0;
}

// C ref: do_name.c namefloorobj() — the #name/'C' "the type of an object upon
// the floor" choice: pick a map square with getpos(), find the object shown
// there (or under the hero) and offer to call its type.
async function namefloorobj() {
    const u = game.u;
    const ydata_nf = (await import('./invent.js')).youmonst_data();
    const hides = u.uundetected && ydata_nf
        && hides_under_flag(ydata_nf);
    const buf0 = `object on map (or '.' for one ${hides ? 'over' : 'under'} you)`;
    const cc = await getpos(buf0, u.ux, u.uy, null, /*force=*/false,
                            game.flags?.verbose !== false);
    if (!cc || cc.x <= 0) return;
    let obj = null, fakeobj = false;
    if (cc.x === u.ux && cc.y === u.uy) {
        obj = vobj_at(u.ux, u.uy);
    } else {
        const glyph = pg_glyph_at(cc.x, cc.y);
        if (glyph?.kind === 'object') ({ fakeobj, obj } = object_from_map(glyph, cc.x, cc.y));
    }
    if (!obj) {
        await pline(`There doesn't seem to be any object ${
            cc.x === u.ux && cc.y === u.uy ? 'under you' : 'there'}.`);
        return;
    }
    /* 'obj' might be an instance of STRANGE_OBJECT if target is a mimic */
    const buf = (obj.otyp !== STRANGE_OBJECT)
        ? simpleonames(obj) : (objects[STRANGE_OBJECT]?.name ?? 'strange object');
    const use_plural = (obj.quan ?? 1) > 1;
    if (Hallucination_u()) {
        const female = !!(u.Upolyd ? u.mfemale : game.flags?.female);
        const unames = [
            (female && game.urole?.name?.f) ? game.urole.name.f : game.urole?.name?.m,
            rank_of(rn2_on_display_rng(30) + 1, game.urole?.mnum, female),
        ];
        unames[2] = bogusmon().name;
        unames[3] = unames[2];
        unames[4] = roguename();
        unames[5] = 'Wibbly Wobbly';
        await pline(`${The(buf)} ${use_plural ? 'decide' : 'decides'} to call you "${
            unames[rn2_on_display_rng(unames.length)]}."`);
    } else if (call_ok(obj) === GETOBJ_EXCLUDE) {
        await pline(`${use_plural ? 'Those' : 'That'} ${buf} can't be assigned a type name.`);
    } else if (!obj.dknown) {
        await pline(`You don't know ${use_plural ? 'those' : 'that'} ${buf} well enough to name ${
            use_plural ? 'them' : 'it'}.`);
    } else {
        await docall(obj);
    }
    if (fakeobj) obj.where = OBJ_FREE;
}

// LARGE_BOX..BAG_OF_TRICKS is the full Is_container() range (objclass.h).
const LARGE_BOX_OTYP = 214, CHEST_OTYP = 215, ICE_BOX_OTYP = 216,
      BAG_OF_HOLDING_OTYP = 219, BAG_OF_TRICKS_OTYP = 220;
// Unlocking tools (objclass.h otyp values from mkobj.js).
const SKELETON_KEY = 221, LOCK_PICK = 222, CREDIT_CARD = 223;
const PM_ROGUE = 8;
// C ref: objclass.h Is_container(o) — any #loot-able floor container
// (large box, chest, ice box, sack, oilskin sack, bag of holding/tricks).
function is_container_otyp(otyp) { return (otyp >= LARGE_BOX_OTYP && otyp <= BAG_OF_TRICKS_OTYP) || !!objects[otyp]?.mod_box; }
// C ref: objclass.h Is_box(o) — large box / chest only: the two *lockable*
// containers.  Narrower than is_container_otyp; #force only recognizes these.
function is_lockbox_otyp(otyp) { return otyp === LARGE_BOX_OTYP || otyp === CHEST_OTYP || !!objects[otyp]?.mod_box; }
// C ref: attrib.h ACURR(x) — current attribute value.
function ACURR(i) { return acurr_eff(i); }
function floor_obj_here(pred) {
    const u = game.u;
    if (!u) return null;
    const objs = (game.level?.objects || []).filter(
        (o) => o.where === OBJ_FLOOR && o.ox === u.ux && o.oy === u.uy && pred(o.otyp));
    return objs.length ? objs[0] : null;
}
// Return every floor container at (x, y) (in floor-chain order), for #loot's
// container_at()-driven single-container / multi-container-menu split.  C ref:
// container_at()/do_loot_cont() iterate the floor object list at the location,
// testing Is_container().
function floor_boxes_at(x, y) {
    // objects_at() is level.objects[x][y] order (topmost first), which is the
    // order C's `for (cobj = level.objects[x][y]; cobj; cobj = cobj->nexthere)`
    // loops in doloot_core() list and ask about the containers.
    return objects_at(x, y).filter((o) => is_container_otyp(o.otyp));
}
// C ref: pickup.c doloot_core() lootmon: label — container_at(cc.x, cc.y,
// FALSE) at an arbitrary (not-necessarily-hero) square, used to decide
// whether directional looting found a container instead of a monster.
function has_container_at(x, y) {
    return (game.level?.objects || []).some(
        (o) => o.where === OBJ_FLOOR && o.ox === x && o.oy === y && is_container_otyp(o.otyp));
}
// C ref: lock.c doforce() — scans for Is_box() (large box/chest) only.
function floor_lockbox_here() { return floor_obj_here(is_lockbox_otyp); }
// C ref: lock.c doforce() iterates svl.level.objects[u.ux][u.uy] via nexthere
// and asks about EVERY Is_box() there, not just the first one ('n' continues to
// the next box).  Order matches the floor object chain.
function floor_lockboxes_here() {
    const u = game.u;
    if (!u) return [];
    // C doforce() walks svl.level.objects[x][y] head-first (newest first); level.objects is
    // a flat push-ordered array, so reverse (same as cmd.js pick_lock()).
    return (game.level?.objects || []).filter(
        (o) => o.where === OBJ_FLOOR && o.ox === u.ux && o.oy === u.uy && is_lockbox_otyp(o.otyp)).reverse();
}

// (the status rows of the modal container renders go through status_sweep/apply_status_cuts)

// C ref: win/tty/wintty.c tty_display_nhwindow NHW_MENU (H2344_BROKEN offx) +
// process_menu_window()/process_text_window().  Draw a partial-width corner
// window over the physical map: blank only the window's column band, draw the
// lines (each already "selector - text" or a header), then the morestr, and
// park the cursor after it.
//   lines   : [{ text, attr }] (attr defaults to normal; the title is inverse)
//   maxcol  : window width for the offx calc (add_menu uses len+2; putstr len+1)
//   morestr : "(end)" for a menu, "--More--" for a text window
//   curPad  : extra columns past the morestr where the cursor parks (the menu's
//             "(end) " has a trailing space -> +1; the text "--More--" -> +0)
export function draw_corner_window(lines, maxcol, morestr, curPad) {
    const disp = game?.nhDisplay;
    if (!disp?.clearScreen) return;
    const cols = disp.cols || 80;
    const rows = disp.rows || 24;
    // A menu window ("(end)" footer) is a tty NHW_MENU; "--More--" is NHW_TEXT.
    const isMenu = morestr === '(end)';
    if (isMenu) {
        // C ref: wintty.c tty_end_menu() — "cut off any lines that are too
        // long": len = strlen(str) + 2; if (len > cols) str[cols - 2] = 0, and
        // the window width (cw->cols) is capped at cols.
        lines = lines.map((ln) => (ln && ln.text && ln.text.length > cols - 2
            ? { ...ln, text: ln.text.slice(0, cols - 2) } : ln));
        maxcol = Math.min(maxcol, cols);
    }
    // H2344_BROKEN: offx = min(min(82, cols/2), cols - maxcol - 1); text at offx+1.
    let offx = Math.min(Math.min(82, Math.floor(cols / 2)), cols - maxcol - 1);
    if (offx < 0) offx = 0;
    const moreRow = lines.length;
    // C ref: wintty.c tty_display_nhwindow(): maxrow >= rows forces offx = 0, and
    // process_menu_window() `if (!cw->offx) term_clear_screen()` -- a full-width
    // menu wipes the whole screen (map and status window included).
    if (isMenu && (moreRow + 1 >= rows
                   || (game.flags?.menu_overlay ?? game.iflags?.menu_overlay) === false)) offx = 0;
    const textCol = offx + 1;
    const fullScreen = isMenu && offx === 0;
    // C ref: wintty.c erase_menu_or_text(): dismissal is docorner() (no docrt,
    // no vision_recalc) unless offx == 0; invent.js dismiss_invent_screen() reads this.
    game._menuOffx = offx;
    // C ref: win/tty/wintty.c erase_menu_or_text() -> docorner() — dismissing a
    // taller corner window sweeps cl_end() through the status window, wiping
    // the tails of the rows it reaches even though this window's own content
    // never touches them.  invent.js's putStatusLines records that cutoff per
    // row (status_sweep); a short window opened right after must inherit it,
    // not draw a freshly recomputed FULL status the real terminal never redrew.
    const carriedCuts = status_cuts_snapshot();
    if (fullScreen) disp.clearScreen();
    if (!fullScreen) {
        // C ref: wintty.c:1940 clears WIN_MESSAGE before drawing a corner
        // window. Only an already-EMPTY stale message survives that clear.
        if (!(game._toplinStale && game._toplinStale === game._pending_message)) {
            const spilled = Math.max(1, game._toplRowsShown | 0);
            game._toplRowsShown = 1;
            disp.clearRow(0);
            for (let r = 1; r < spilled; r++) {
                disp.clearRow(r);
                render_map_row_to_grid(r);
            }
            game._pending_message = '';
            game._toplPromptMsg = null;
        }
        for (let r = 0; r <= moreRow && r < 22; r++)
            for (let c = offx; c < cols; c++) disp.setCell(c, r, ' ', NO_COLOR, 0);
    }
    for (let r = 0; r < lines.length; r++) {
        const ln = lines[r];
        if (!ln || !ln.text) continue;
        disp.putstr(textCol, r, isMenu ? ln.text : textwin_line(ln.text), ln.color ?? NO_COLOR, ln.attr || 0);
        if (!isMenu && utf8_symhandling()) disp.setCell(textCol, r, ' ', NO_COLOR, 0);
    }
    disp.putstr(textCol, moreRow, morestr, NO_COLOR, 0);
    if (!fullScreen) {
        // A corner window overwrites only its own rectangle. Keep the physical
        // map and status outside it, including their shared terminal row.
        status_sweep(offx, isMenu ? moreRow : moreRow - 1);
        // docrt()'s cls() blanked the status window and nothing has run bot()
        // since (see botl_flush): it stays blank under this window.
        if (game._statusClsBlank) blank_status_rows(disp);
        else apply_status_cuts(disp, { col: offx, lastRow: moreRow }, carriedCuts);
    }
    disp.setCursor(textCol + morestr.length + (curPad || 0), moreRow);
    game._modal_screen = 'container';
}

// C ref: hacklib.c upstart().
function capitalize(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }

// objnam.c safe_qbuf() (js/pickup.js) builds every loot prompt below.

// C ref: use_container():3075-3082 — the prompt is safe_qbuf() over
// yname()/ysimple_name() ("Do what with <the/your/Shk's box>?"), or, when
// nothing can be taken out and contents are already known (`outmaybe` false,
// which also hides the o/b entries), Yname2()/Ysimple_name2() with " is
// empty.  Do what with it?" (two spaces after the period).
function loot_prompt_text(box, outmaybe) {
    return outmaybe
        ? safe_qbuf('Do what with ', '?', box, yname, ysimple_name, 'it')
        : safe_qbuf('', ' is empty.  Do what with it?', box,
                         (o) => capitalize(yname(o)),
                         (o) => capitalize(ysimple_name(o)), 'This');
}

// C ref: pickup.c in_or_out_menu().  Build and render the "Do what with <box>?"
// PICK_ONE corner menu.  The menu always offers ':' (look inside) and 'q'
// (quit, pre-selected default when there is no next container); 'o'/'b' appear
// when the container has contents (outokay) and 'i'/'r'/'s' when the hero
// carries other inventory (inokay).
function render_in_or_out_menu(box, outokay, inokay, alreadyused, more_containers,
                               deselected = false) {
    // C ref: in_or_out_menu()'s entries name the box with thesimpleoname().
    const name = thesimpleoname(box);
    const title = loot_prompt_text(box, outokay);
    // C ref: menuselector = flags.lootabc ? abc_chars : lootchars.  With the
    // 'lootabc' option on, the entries are lettered a/b/c/d/e in place of the
    // mnemonic o/i/b/r/s.  a.a_int (1..8) indexes the selector; element [0]
    // ('_') is a skipped placeholder.
    const sel = game?.flags?.lootabc ? '_:abcdenq' : '_:oibrsnq';
    const lines = [{ text: title, ...menuHeadStyle() }, { text: '' }];
    lines.push({ text: `${sel[1]} - Look inside ${name}` });
    if (outokay) lines.push({ text: `${sel[2]} - take something out` });
    if (inokay) lines.push({ text: `${sel[3]} - put something in` });
    if (outokay) lines.push({ text: `${sel[4]} - ${inokay ? 'both; ' : ''}take out, then put in` });
    if (inokay) {
        lines.push({ text: `${sel[5]} - ${outokay ? 'both reversed; ' : ''}put in, then take out` });
        lines.push({ text: `${sel[6]} - stash one item into ${name}` });
    }
    lines.push({ text: '' }); // C: add_menu_str(win, "") — blank separator
    // C ref: in_or_out_menu() — 'n' carries MENU_ITEMFLAGS_SELECTED and 'q'
    // gets it only when there is no next container, so exactly one of the two
    // shows the PICK_ONE selection indicator '*' (count == -1).
    // MENU_UNSELECT_ALL / MENU_UNSELECT_PAGE clear it back to '-'.
    const mark = (on) => (on && !deselected ? '*' : '-');
    if (more_containers) lines.push({ text: `${sel[7]} ${mark(true)} loot next container` });
    lines.push({ text: `${sel[8]} ${mark(!more_containers)} ${alreadyused ? 'done' : 'do nothing'}` });
    // add_menu width convention: cw.maxcol = max(str.length + 2), vs "(end) ".
    let maxcol = '(end) '.length;
    for (const ln of lines) maxcol = Math.max(maxcol, ln.text.length + 2);
    draw_corner_window(lines, maxcol, '(end)', 1);
}


// C ref: end.c container_contents(box, FALSE, FALSE, TRUE) + win/tty
// process_text_window().  Render "Contents of <box>:", a blank line, then the
// sorted content stacks (each with two leading spaces), as a corner window with
// a "--More--" footer.  Sets cknown (we're looking at the contents now).
async function render_container_contents(box) {
    box.cknown = 1;
    const { tty_putstr_text } = await import('./pager.js');
    const { the, doname_with_price_c } = await import('./objnam.js');
    const raw = [`Contents of ${the(xname(box))}:`, ''];
    // sortflags mirror the default options (sortloot=loot, sortpack=on).
    const sorted = sortloot(box.cobj || [], SORTLOOT_LOOT | SORTLOOT_PACK, false, null);
    for (const sli of sorted) {
        if (!sli.obj) break;
        raw.push('  ' + doname_with_price_c(sli.obj));
    }
    // tty_putstr() NHW_MENU: compress_str(), maxcol = max(strlen + 1) of the UNBROKEN
    // text, then lines of CO or more columns are broken at the last space.
    const lines = [];
    let maxcol = 0;
    for (const t of raw) maxcol = Math.max(maxcol, tty_putstr_text(lines, t));
    draw_corner_window(lines.map((text) => ({ text })), maxcol, '--More--', 0);
}

// C ref: end.c container_contents(box, FALSE, FALSE, TRUE) — an empty box only
// gets pline("%s is empty.") + display_nhwindow(WIN_MESSAGE, FALSE) (a --More--
// for the pending line); a non-empty one gets the contents window, which
// process_text_window() dismisses with " \r\n\033" only.
async function look_in_container(box, menuUp = false) {
    if (!(box.cobj && box.cobj.length)) {
        if (menuUp) await dismiss_invent_screen(); /* in_or_out_menu() was destroyed */
        box.cknown = 1; /* we're looking at the contents now */
        await pline(`${capitalize(thesimpleoname(box))} is empty.`);
        await (await import('./display.js')).display_nhwindow_message();
        return;
    }
    await render_container_contents(box);
    for (;;) {
        const k = await nhgetch();
        // process_text_window(): dmore(quitchars); ESC leaves dismiss_more == 1 (^A then dismisses too).
        if (xwaitforspace_quit(k)) break;
    }
    // C ref: end.c:1658 destroys this NHW_MENU text window before returning.
    await dismiss_invent_screen(true);
}

// C ref: use_container() inokay — the hero carries something other than the
// container itself.
function inv_other_than(box) {
    const inv = Array.isArray(game.invent) ? game.invent : [];
    return inv.some((o) => o !== box);
}

// C ref: pickup.c traditional_loot() — menustyle:Traditional looting by
// prompts: query_classes() then askchain() over the hero's inventory (put in)
// or the container's contents (take out).  'm' on the class prompt falls back
// to menu_loot() via menu_on_request.  Returns true iff something was moved.
async function traditional_loot(box, put_in) {
    game._pickup = game._pickup || {};
    const saved = game._pickup.current_container;
    game._pickup.current_container = box;
    try {
        let action, objlist, actionfunc, checkfunc;
        if (put_in) {
            action = 'put in';
            objlist = inventoryArray();
            actionfunc = in_container;
            checkfunc = ck_bag;
        } else {
            action = 'take out';
            objlist = box.cobj;
            actionfunc = out_container;
            checkfunc = null;
            game._pickup_encumbrance = 0; /* used to limit verbosity */
        }
        const selection = { buf: '' }, one_by_one = { value: false },
              allflag = { value: false }, menu_on_request = { value: 0 };
        if (await query_classes(selection, one_by_one, allflag, action, objlist,
                                false, menu_on_request)) {
            const olets = one_by_one.value ? []
                : [...selection.buf].map((ch) => ch.charCodeAt(0));
            return (await askchain(objlist, olets, allflag.value, actionfunc,
                                   checkfunc, 0, action)) > 0;
        } else if (menu_on_request.value < 0) {
            return (put_in ? await menu_loot_in(box, menu_on_request.value)
                           : await menu_loot_out(box, menu_on_request.value)) > 0;
        }
        return false;
    } finally {
        game._pickup.current_container = saved;
    }
}

// C ref: pickup.c use_container().  Loot an unlocked, untrapped floor container:
// loop the in/out menu — ':' shows contents (costs a turn), 'q'/ESC quits.
// Take-out and put-in use the class/item menus; stash-one uses getobj with a
// count allowance.  Returns 1 (ECMD_TIME) iff a turn elapsed, else 0.
async function use_container(box, more_containers) {
    let used = 0;
    let inspected = false;
    game._pickup = game._pickup || {};
    game._pickup.sellobj_first = true; // in_container() should call sellobj_state()
    // C ref: pickup.c use_container() — `if (!u_handsy()) return ECMD_OK;`
    if (!(await (await import('./pickup.js')).u_handsy())) return 0;
    box.lknown = 1;
    // C ref: pickup.c:3001-3012 — a trapped container goes off instead of
    // opening; the turn is used up even if the trap fails.
    if (box.otrapped) {
        const { chest_trap } = await import('./trap.js');
        const { nomul } = await import('./hack.js');
        if (box.where === OBJ_INVENT) {
            const { xname } = await import('./objnam.js');
            await pline(`You open the ${await xname(box)}...`);
        }
        await chest_trap(box, 6 /* HAND */, false);
        if ((game.multi || 0) >= 0) {
            nomul(-1);
            game.multi_reason = 'opening a container';
            game.nomovemsg = '';
        }
        game._pickup.abort_looting = true;
        return 1;
    }
    // C ref: pickup.c:3014-3036 — check for Schroedinger's Cat, then a cursed
    // bag of holding (or tricks) with contents loses items (is_boh_item_gone's
    // rn2(13) per item) before the what-to-do prompt is built.
    const quantum_cat = box.otyp === LARGE_BOX_OTYP && (box.spe | 0) === 1;
    if (quantum_cat) {
        await observe_quantum_cat(box, true, true);
        used = 1;
    }
    const cursed_mbag = (box.otyp === BAG_OF_HOLDING_OTYP || box.otyp === BAG_OF_TRICKS_OTYP)
        && !!box.cursed && !!(box.cobj && box.cobj.length);
    if (cursed_mbag) {
        const loss = await boh_loss(box, box.where === OBJ_INVENT);
        if (loss) {
            used = 1;
            await pline(`You owe ${loss} ${currency(loss)} for lost merchandise.`);
            box.owt = weight(box);
        }
    }
    // C ref: use_container() outmaybe = outokay || !cknown — the take-out
    // choices ('o'/'b') still appear for a container whose contents aren't
    // known yet, even if it turns out to be empty; only a container already
    // known-empty (cknown && !Has_contents) hides them.
    let outmaybe = !!(box.cobj && box.cobj.length) || !box.cknown;
    // C: inokay = invent && (invent != container || invent->nobj) — the hero
    // carries something OTHER than the container itself.
    let inokay = inv_other_than(box);
    const sel = game?.flags?.lootabc ? '_:abcdenq' : '_:oibrsnq';
    const ms = menu_style();
    let action;
    if (ms === MENU_TRADITIONAL || ms === MENU_COMBINATION) {
        // C ref: use_container() TRADITIONAL|COMBINATION arm — a tty_yn_function
        // prompt, "Do what with <box>? [:oibrs nq or ?] (q)".
        for (;;) { // repeats iff '?' or ':' gets chosen
            outmaybe = !!(box.cobj && box.cobj.length) || !box.cknown;
            let pbuf = ':', xbuf = '';
            if (outmaybe) pbuf += 'o'; else xbuf += 'o';
            if (inokay) pbuf += 'i'; else xbuf += 'i';
            if (outmaybe) pbuf += 'b'; else xbuf += 'b';
            if (inokay) pbuf += 'rs'; else xbuf += 'rs';
            pbuf += ' ';
            if (more_containers) pbuf += 'n'; else xbuf += 'n';
            pbuf += 'q';
            if (game.iflags?.cmdassist !== false) pbuf += ' or ?'; else xbuf += '?';
            if (xbuf) pbuf += '\x1b' + xbuf;
            const qbuf = loot_prompt_text(box, outmaybe);
            const c = await yn_function(qbuf, pbuf, more_containers ? 'n' : 'q', true);
            if (c === '?') {
                await explain_container_prompt(!!more_containers);
            } else if (c === ':') {
                inspected = true;
                if (!box.cknown) used = 1; // gaining info costs a turn
                await look_in_container(box);
            } else {
                action = c;
                break;
            }
        }
    } else if (!inokay && !outmaybe) {
        // nothing to take out, nothing to put in; trying to do both will
        // yield proper feedback
        action = 'b';
    } else {
        // C ref: win/tty/wintty.c process_menu_window() builds `resp` from the
        // selectors of the entries ACTUALLY on the page, plus " 0123456789\033\n\r"
        // + default_menu_cmds; dmore()->xwaitforspace() bells and re-reads for
        // anything outside it.  So a stray key over an open loot menu neither
        // closes it nor leaks into rhack() as a command — the screen just doesn't
        // change.
        // wintype.h MENU_FIRST_PAGE/LAST/NEXT/PREVIOUS, SELECT_ALL/UNSELECT_ALL/
        // INVERT_ALL, SELECT_PAGE/UNSELECT_PAGE/INVERT_PAGE, SEARCH.
        const MENU_CMDS = '^|><.-@,\\~:';
        // C ref: wintty.c tty_display_nhwindow() NHW_MENU, corner (offx != 0) arm —
        // an unacknowledged top line is paged first, then tty_clear_nhwindow
        // (WIN_MESSAGE) blanks the message window outright: the getobj/#loot
        // prompt that preceded the menu is GONE once it closes; without this the
        // next flush_screen() repainted it.
        await (await import('./display.js')).display_nhwindow_message(); // a pline()d line (_toplinSoft) is as unacknowledged as _toplin === 1
        game._pending_message = '';
        game._toplin = 0;
        let deselected = false;
        let c = 'q';
        /* C ref: wintty.c process_menu_window() `counting`/`count`: a nonzero digit
           starts a count, and ESC while counting only abandons the count
           (`case '\033': if (!counting) { ...cancel }`, else only stop count). */
        let counting = false, cnt = 0;
        for (;;) { // repeats iff ':' (look inside) gets chosen
            outmaybe = !!(box.cobj && box.cobj.length) || !box.cknown;
            let respsel = sel[1]; // ':' look inside is always present
            if (outmaybe) respsel += sel[2] + sel[4];
            if (inokay) respsel += sel[3] + sel[5] + sel[6];
            if (more_containers) respsel += sel[7];
            respsel += sel[8];
            render_in_or_out_menu(box, outmaybe, inokay, used !== 0, !!more_containers,
                                  deselected);
            let ch = '';
            // C ref: process_menu_window() loop head `if (reset_count) { counting = FALSE; count = 0; }
            // else reset_count = TRUE;` runs once per ACCEPTED key (a digit leaves reset_count FALSE, so
            // the very next accepted key keeps the count; the one after that clears it).
            let resetCount = true, headPending = true;
            for (;;) { // xwaitforspace(resp): ignore keys outside the response set
                if (headPending) {
                    headPending = false;
                    if (resetCount) { counting = false; cnt = 0; } else resetCount = true;
                }
                const key = xwaitforspace_note(await nhgetch());
                ch = (key === 27) ? '\x1b' : String.fromCharCode(key);
                if (respsel.includes(ch)) break;             // explicit menu choice
                /* xwaitforspace() also accepts gm.mapped_menu_cmds; process_menu_window()
                   then runs the key through map_menu_cmd() */
                if (mapped_menu_cmds().includes(ch)) ch = map_menu_cmd(ch);
                if (respsel.includes(ch)) break;
                if (ch === '\x1b' && counting) { headPending = true; continue; }   // ESC only stops the count
                if (ch === '\x1b' || ch === '\n' || ch === '\r' || ch === ' ') break;
                if (ch >= '0' && ch <= '9') {                // count prefix: no redraw
                    cnt = cnt * 10 + (ch.charCodeAt(0) - 48);
                    if (cnt !== 0) { counting = true; resetCount = false; }   // leading zeros are ignored
                    headPending = true;
                    continue;
                }
                if (ch === '-' || ch === '\\') {             // deselect the default
                    if (!deselected) { deselected = true; break; }
                    continue;
                }
                if (MENU_CMDS.includes(ch)) { headPending = true; continue; }   // no-op on a 1-page PICK_ONE
                // not in resp: tty_nhbell() and read the next key
            }
            counting = false; cnt = 0;                       // any other key ends the count
            if (ch === '-' || ch === '\\') continue;         // redraw with '-' marker
            // C in_or_out_menu() dismisses its window before returning the action.
            // Restore its corner before a narrower contents menu is drawn.
            if (game._menuOffx > 0) corner_menu_destroyed();
            else await dismiss_invent_screen();
            if (ch === sel[1]) { // ':' look inside
                inspected = true;
                if (!box.cknown) used = 1; // gaining info costs a turn
                await look_in_container(box, true);
                continue;
            }
            // C ref: '\033' cancels (select_menu -> -1 -> 'q'); ' ', '\n' and '\r'
            // commit the pre-selected default entry, which is 'n' when there is
            // another container and 'q' otherwise.
            if (ch === '\x1b') c = 'q';
            else if (ch === ' ' || ch === '\n' || ch === '\r') c = more_containers ? sel[7] : sel[8];
            else c = ch;
            break;
        }
        // Map the chosen accelerator back to the canonical loot action.  The menu is
        // rendered with the same accelerators (lootabc's a/b/c/d/e or the mnemonic
        // o/i/b/r/s), and the picked slot maps to lootchars[slot].  C ref: pickup.c
        // in_or_out_menu() return -> use_container() c.
        const lootchars = '_:oibrsnq';
        const idx = sel.indexOf(c);
        action = idx >= 1 ? lootchars[idx] : 'q';
    }
    // C ref: use_container() loot_out/loot_in/loot_in_first.  'r' is "both
    // reversed", so its put-in half runs FIRST.
    const loot_out = (action === 'o' || action === 'b' || action === 'r');
    const loot_in0 = (action === 'i' || action === 'b' || action === 'r');
    const loot_in_first = (action === 'r');
    // C ref: use_container() emptymsg — Ysimple_name2(): "Your bag" for a
    // carried container, "The chest" (or "<Shk>'s chest") for one on the floor.
    const emptymsg = `${capitalize(ysimple_name(box))} is ${(quantum_cat || cursed_mbag) ? 'now ' : ''}empty.`;
    const do_out = async () => {
        if (box.cobj && box.cobj.length) {
            if (menu_style() === MENU_TRADITIONAL ? await traditional_loot(box, false)
                                                  : await menu_loot_out(box)) used = 1;
        } else {
            // C ref: use_container() — Has_contents() false: pline1(emptymsg)
            // ("The <box> is empty."); gaining that info costs a turn the first
            // time (cknown was false), then cknown is set.
            if (!box.cknown) used = 1;
            await pline(emptymsg);
            box.cknown = 1;
        }
        // C: recalculate `inokay` in case something was just taken out and
        // inventory is no longer empty or no longer just the container.
        inokay = inv_other_than(box);
    };
    if (loot_out && !loot_in_first) await do_out();
    let loot_in = loot_in0, stash_one = (action === 's');
    if ((loot_in || stash_one) && !inokay) {
        const invn = Array.isArray(game.invent) ? game.invent : [];
        await pline(`You don't have anything${invn.length ? ' else' : ''} to ${stash_one ? 'stash' : 'put in'}.`);
        loot_in = stash_one = false;
    }
    if (loot_in) {
        if (menu_style() === MENU_TRADITIONAL ? await traditional_loot(box, true)
                                              : await menu_loot_in(box)) used = 1;
    }
    else if (stash_one) {
        // C ref: pickup.c:3174-3184 — stash a selected stack (or count), undoing
        // a split if the container rejects it without consuming a turn.
        await dismiss_invent_screen();
        const { stash_ok, in_container } = await import('./pickup.js');
        const { GETOBJ_ALLOWCNT, unsplitobj } = await import('./invent.js');
        game._pickup = game._pickup || {};
        const saved = game._pickup.current_container;
        game._pickup.current_container = box;
        const obj = await getobj('stash', stash_ok, GETOBJ_PROMPT | GETOBJ_ALLOWCNT);
        if (obj) {
            if (await in_container(obj)) used = 1;
            else unsplitobj(obj);
        }
        game._pickup.current_container = saved;
    }
    if (loot_out && loot_in_first) await do_out();
    // C ref: use_container() `containerdone:` — anything actually done reveals
    // the contents, which is what makes doname() start saying "containing N".
    // C: `if (gc.current_container) cknown = 1` — a magic bag that exploded in in_container() is gone (on the shop
    // bill as a used-up item, or deleted), so it is not marked as having known contents.
    const intact = box.where !== OBJ_FREE && box.where !== OBJ_ONBILL && box.where !== OBJ_DELETED;
    if (used && intact) box.cknown = 1;
    delete game._modal_screen;
    (await import('./shk.js')).sellobj_state(SELL_NORMAL); // in case in_container() set it
    if (objects[box.otyp]?.mod_box && intact && (used || inspected))
        await (await import('./extensions.js')).extensionObjectEvent(box, 'loot');
    return used ? 1 : 0;
}

// C ref: drawing.c def_oc_syms[].sym, indexed by oclass — every add_menu() in
// pickup.c's class/item menus passes this as the entry's GROUP accelerator.
const DEF_OC_SYMS = [
    '\0', ']', ')', '[', '=', '"', '(', '%', '!', '?',
    '+', '/', '$', '*', '`', '0', '_', '.',
];

// process_menu_window auto-accelerator advance: 'a'..'z' then 'A'..'Z'.
function nextMenuCh(ch) {
    if (ch === 'z') return 'A';
    if (ch === 'Z') return 'a';
    return String.fromCharCode(ch.charCodeAt(0) + 1);
}

// A PICK_ANY menu item line: "<accel> <sel> <text>", where the selection
// indicator is '-' (off), '+' (on), or '#' (counted).
// C ref: wintty.c tty_add_menu "%c - " + set_item_state.
function menuItemLine(it) {
    return `${it.letter} ${it.selected ? (it.count > 0 ? '#' : '+') : '-'} ${it.desc}`;
}


// Shared PICK_ANY selection loop for the loot menus: render selection state,
// read one key, apply a menu command (invert/select/deselect all) or toggle
// the matching accelerator, repeat until <return>/space (confirm) or ESC
// (cancel).  Returns the selected items, or null on cancel.  C ref: wintty.c
// process_menu_window() + set_all/unset_all/invert_all under the default
// menuinvertmode 1 (SKIPINVERT entries never bulk-select, only deselect).
async function run_pickany_menu(items, buildLines) {
    // menuitem_invert_test(mode 0) under menuinvertmode 1: non-SKIPINVERT items
    // always toggle; SKIPINVERT items toggle only when already selected.
    const invert_ok = (it) => !it.skipinvert || it.selected;
    let searchBlankTop = false;
    let count = 0, counting = false;
    /* C ref: wintty.c tty_display_nhwindow() NHW_MENU — a pending topline
       (TOPLINE_NEED_MORE) is paged with --More-- before the menu is drawn. */
    await (await import('./display.js')).display_nhwindow_message();
    const toggle = (it, counted, n) => {
        it.selected = counted ? n > 0 : !it.selected;
        it.count = it.selected && counted ? n : -1;
    };
    for (;;) {
        const lines = buildLines();
        let maxcol = '(end) '.length;
        for (const ln of lines) maxcol = Math.max(maxcol, ln.text.length + 2);
        if (searchBlankTop) lines[0] = { text: '' };
        draw_corner_window(lines, maxcol, '(end)', 1);
        const gacc = new Set();
        for (const it of items)
            if (it.groupacc && (it.groupacc !== it.letter || it.groupacc === '$'))
                gacc.add(it.groupacc);
        const key = await nhgetch();
        const ch = String.fromCharCode(key);
        if (!items.some((it) => it.letter === ch) && !gacc.has(ch)
            && !" 0123456789\x1b\r\n><^|@~.,-\\:".includes(ch)) continue;
        // C ref: wintty.c:1563-1615 — Escape stops a pending count first.
        if (ch >= '0' && ch <= '9' && (counting || !gacc.has(ch))) {
            count = count * 10 + key - 48;
            counting = count !== 0;
            continue;
        }
        if (xwaitforspace_note(key) === 27 && counting) { count = 0; counting = false; continue; }
        const useCount = counting, useN = count;
        count = 0; counting = false;
        if (key === 27) return null;
        if (key === 13 || key === 10) break;
        if (ch === ' ') break;                   // single-page: space confirms
        if (ch === ':') {
            // C ref: wintty.c:1700-1732 — search toggles matching selectable
            // rows, including SKIPINVERT entries, using their stored text.
            const reply = await hooked_tty_getlin('Search for:', null);
            searchBlankTop = true;
            if (reply && reply[0] !== '\x1b') {
                for (const it of items)
                    if (pmatchi(`*${reply}*`, `${it.letter} - ${it.desc}`))
                        toggle(it, useCount, useN);
            }
            continue;
        }
        if (ch === '@' || ch === '~') {           // invert all / current page
            for (const it of items) if (invert_ok(it)) toggle(it, false, -1);
            continue;
        }
        if (ch === '.' || ch === ',') {           // select all / current page
            for (const it of items) if (!it.skipinvert) { it.selected = true; it.count = -1; }
            continue;
        }
        if (ch === '-' || ch === '\\') {          // unselect all / current page
            for (const it of items) { it.selected = false; it.count = -1; }
            continue;
        }
        // C ref: wintty.c process_menu_window() — the gacc[] test runs BEFORE
        // the per-item selector scan, so a key matching some item's GROUP
        // accelerator inverts that whole group (invert_all(acc)); a group
        // accelerator equal to its own item's selector is excluded from gacc,
        // except GOLD_SYM.  Without this, '$' on the "Put in what type of
        // objects?" menu (selector 'b', group '$') selected nothing.
        if (gacc.has(ch)) {
            for (const it of items) if (it.groupacc === ch) {
                it.selected = !it.selected;
                it.count = it.selected && useCount ? useN : -1;
            }
            continue;
        }
        const hit = items.find((it) => it.letter === ch);
        if (hit) toggle(hit, useCount, useN);
        // any other key: ignored (PICK_ANY keeps waiting)
    }
    return items.filter((it) => it.selected);
}

// C ref: pickup.c menu_loot() item-menu arm — query_objlist(buf, olist,
// INVORDER_SORT|INCLUDE_VENOM[|USE_INVLET], PICK_ANY, allow) drives the paged
// tty menu (js/invent.js tty_select_menu).  Returns the {obj, count} picks in
// menu order.
async function query_objlist_loot(qstr, olist, qflags, allow) {
    const pick_list = {};
    const n = await query_objlist(qstr, olist, qflags, pick_list, PICK_ANY, allow);
    return n > 0 ? pick_list.list : [];
}

// C ref: menu_loot() loop body — split a counted pick, run in/out_container(),
// and merge the halves again when it did not move (res <= 0).  Returns false
// when the loop must stop (res < 0 or the container is gone).
async function loot_pick(pick, func) {
    let otmp = pick.obj;
    if (pick.count > 0 && pick.count < otmp.quan) otmp = splitobj(otmp, pick.count);
    const res = await func(otmp);
    if (res <= 0) {
        if (!game._pickup.current_container) return false;
        if (otmp !== pick.obj) unsplitobj(otmp);
        if (res < 0) return false;
    }
    return true;
}

// C ref: do_wear.c:3126 query_objlist("What do you want to take off?", invent,
// SIGNAL_NOMENU|USE_INVLET|INVORDER_SORT, PICK_ANY, filter).  Returns -1 when no
// item passes the filter, else the chosen objects (possibly none).
async function query_objlist_takeoff(allow) {
    const pick_list = {};
    const n = await query_objlist('What do you want to take off?', game.invent,
                                  SIGNAL_NOMENU | USE_INVLET | INVORDER_SORT,
                                  pick_list, PICK_ANY, allow);
    if (n < 0) return -1;
    return n > 0 ? pick_list.list.map((p) => p.obj) : [];
}

// C ref: do_wear.c:3022 doddoremarm() — select removable slots, then start
// or resume the take_off occupation; the occupation accounts for game time.
export async function doddoremarm() {
    const g = game;
    const { takeoff_ctx, take_off } = await import('./do_wear.js');
    const doff = takeoff_ctx();
    if (doff.what || doff.mask) {
        await pline(`You continue ${doff.disrobing}.`);
        g._takeoff_occupation = true;
        return 0;
    }
    if (!g.uwep && !g.uswapwep && !g.uquiver && !g.uamul && !g.ublindf
        && !g.uleft && !g.uright && !wearing_armor()) {
        await pline('You are not wearing anything.');
        return 0;
    }
    add_valid_menu_class(0); /* reset (do_wear.c:3036) */
    // C ref: doddoremarm() — menustyle:Traditional asks the class prompt
    // first (ggetobj); a result below -1 ('m') or any other style opens the
    // menu_remarm() path.
    let result = 0;
    if (menu_style() !== MENU_TRADITIONAL
        || (result = await ggetobj('take off', select_off, 0, false, null)) < -1)
        await menu_remarm(result);

    if (doff.mask) {
        doff.disrobing = (doff.mask & ~WEAPON_SLOT_MASK) ? 'disrobing' : 'disarming';
        g._takeoff_occupation = !!(await take_off());
    }
    return 0; /* ECMD_OK: take_off() accounts for the time itself */
}

// C ref: do_wear.c menu_remarm(retry) — the take-off item menu, preceded by the
// class menu (Full) or ggetobj()'s class prompt (Combination).
async function menu_remarm(retry) {
    const ms = menu_style();
    let all_worn_categories = true;
    if (retry) {
        all_worn_categories = (retry === -2);
    } else if (ms === MENU_FULL) {
        all_worn_categories = false;
        const picks = await query_category('What type of things do you want to take off?',
            inventoryArray(), WORN_TYPES | ALL_TYPES | UNPAID_TYPES | BUCX_TYPES, PICK_ANY);
        if (!picks.length) { await dismiss_invent_screen(); return 0; }
        for (const p of picks) {
            if (p.a_int === ALL_TYPES_SELECTED) all_worn_categories = true;
            else add_valid_menu_class(menu_class_char(p.a_int));
        }
    } else if (ms === MENU_COMBINATION) {
        const ggofeedback = { value: 0 };
        const i = await ggetobj('take off', select_off, 0, true, ggofeedback);
        if (ggofeedback.value & ALL_FINISHED) return 0;
        all_worn_categories = (i === -2);
    }
    if (menu_class_present('u') || menu_class_present('B')
        || menu_class_present('U') || menu_class_present('C')
        || menu_class_present('X'))
        all_worn_categories = false;

    const chosen = await query_objlist_takeoff(all_worn_categories ? is_worn : is_worn_by_type);
    await dismiss_invent_screen();
    if (chosen === -1) {
        if (ms !== MENU_COMBINATION) await pline('There is nothing else you can remove or unwield.');
        return 0;
    }
    if (chosen === null) return 0;
    for (const obj of chosen) await select_off(obj);
    return 0;
}

// Worn-mask bits for the three weapon slots (js/invent.js QW_* convention).
const WEAPON_SLOT_MASK = 0x100 | 0x200 | 0x400;

// The qflags menu_loot() hands query_category() for both sides.
const MENU_LOOT_QFLAGS = ALL_TYPES | UNPAID_TYPES | BUCX_TYPES | CHOOSE_ALL | JUSTPICKED;

// class numbers come back from query_category() as a_int; valid_menu_classes[]
// holds class SYMBOLS here (js/pickup.js allow_category()).
function menu_class_char(a_int) { return typeof a_int === 'number' ? DEF_OC_SYMS[a_int] : a_int; }

// C ref: pickup.c menu_loot(retry=0, put_in=FALSE) for menustyle:Full — pick the
// object classes ("Take out what type of objects?"), then the items ("Take out
// what?"), then out_container() each.  Returns the number removed (>0 => a turn
// elapsed).
async function menu_loot_out(box, retry = 0) {
    // C ref: menu_loot(): the class menu (query_category) only under
    // menustyle:Full and a first try; otherwise all_categories = (retry == -2)
    // or TRUE, and the classes query_classes() collected stay valid.
    let autopick = false, all_categories = true, loot_everything = false;
    if (!retry) add_valid_menu_class(0);
    if (retry) {
        all_categories = (retry === -2);
    } else if (menu_style() === MENU_FULL) {
        all_categories = false;
        const picks = await query_category('Take out what type of objects?',
                                           box.cobj, MENU_LOOT_QFLAGS, PICK_ANY);
        if (!picks.length) return 0;   // no non-autopick category filters specified
        for (const p of picks) {
            if (p.a_int === 'A') {
                loot_everything = autopick = true;
            } else if (p.a_int === ALL_TYPES_SELECTED) {
                all_categories = true;
            } else {
                add_valid_menu_class(menu_class_char(p.a_int));
                loot_everything = false;
            }
        }
    }
    const allow = (o) => loot_everything || all_categories || allow_category(o);

    let chosen;
    if (autopick) {
        box.cknown = 1;   // C: menu_loot(): !put_in -> current_container->cknown = 1
        chosen = (box.cobj || []).filter(allow);
    } else {
        box.cknown = 1;   // C: set just before query_objlist() on the take-out side
        chosen = await query_objlist_loot('Take out what?', box.cobj,
            INVORDER_SORT | INCLUDE_VENOM, all_categories ? () => true : allow);
    }
    if (!chosen.length) return 0;

    // Take-out messages page with --More-- over the MAP (not the menu), so drop
    // the corner-menu overlay and start the topline fresh.  C ref: out_container
    // -> lift_object() + pickup_prinv -> prinv -> pline (update_topl accumulation
    // + more()).  menu_loot() zeroes gp.pickup_encumbrance for out_container().
    delete game._modal_screen;
    game._pending_message = '';
    game._toplin = 0;
    game._pickup_encumbrance = 0;
    game._pickup = game._pickup || {};
    const saved = game._pickup.current_container;
    game._pickup.current_container = box;
    // C: autopick sums out_container()'s results; the menu path counts picks.
    let n = autopick ? 0 : chosen.length;
    if (autopick) {
        for (const obj of chosen) {
            if (!game._pickup.current_container) break;
            if ((box.cobj || []).indexOf(obj) < 0) continue;
            const res = await out_container(obj);
            if (res > 0) n += res;
            if (res < 0) break;
        }
    } else {
        for (const pick of chosen) {
            if (!game._pickup.current_container) break;
            if (!await loot_pick(pick, out_container)) break;
        }
    }
    game._pickup.current_container = saved;
    return n;
}

// C ref: pickup.c menu_loot(retry=0, put_in=TRUE) for menustyle:Full — the
// class menu, then the item menu, then in_container() each.  Returns the number
// inserted (>0 => the command elapses a turn).
async function menu_loot_in(box, retry = 0) {
    // C ref: pickup.c menu_loot(): the class menu (query_category) only under
    // menustyle:Full and a first try; otherwise all_categories = (retry == -2)
    // or TRUE, and the classes query_classes() collected stay valid.
    let autopick = false, all_categories = true, loot_justpicked = false;
    let loot_everything = false, count = 0;
    if (!retry) add_valid_menu_class(0);
    if (retry) {
        all_categories = (retry === -2);
    } else if (menu_style() === MENU_FULL) {
        all_categories = false;
        const picks = await query_category('Put in what type of objects?',
                                           inventoryArray(), MENU_LOOT_QFLAGS, PICK_ANY);
        if (!picks.length) return 0;   // no non-autopick category filters specified
        for (const p of picks) {
            if (p.a_int === 'A') {
                loot_everything = autopick = true;
            } else if (p.a_int === 'P') {
                loot_justpicked = true;
                count = Math.max(0, p.count);
                add_valid_menu_class('P');
                loot_everything = false;
            } else if (p.a_int === ALL_TYPES_SELECTED) {
                all_categories = true;
            } else {
                add_valid_menu_class(menu_class_char(p.a_int));
                loot_everything = false;
            }
        }
    }
    const allow = (o) => loot_everything || all_categories || allow_category(o);

    let chosen, lone = false;
    if (autopick) {
        chosen = inventoryArray().filter(allow);
    } else if (loot_justpicked
               && inventoryArray().filter((o) => o.pickup_prev).length === 1) {
        // C: the lone just-picked item goes in without an item menu, split to
        // the count the 'P' entry was given.
        let otmp = inventoryArray().find((o) => o.pickup_prev);
        if (count > 0 && count < otmp.quan) otmp = splitobj(otmp, count);
        chosen = [otmp];
        lone = true;
    } else {
        let mflags = INVORDER_SORT | INCLUDE_VENOM;
        if (game.flags?.invlet_constant !== false) mflags |= USE_INVLET;
        if (loot_justpicked) mflags |= JUSTPICKED;
        chosen = await query_objlist_loot('Put in what?', inventoryArray(), mflags, allow);
    }
    if (!chosen.length) return 0;

    // The put-in messages page over the MAP, not the menu.
    delete game._modal_screen;
    game._pending_message = '';
    game._toplin = 0;
    const { in_container } = await import('./pickup.js');
    game._pickup = game._pickup || {};
    const saved = game._pickup.current_container;
    game._pickup.current_container = box;
    // C ref: pickup.c:3265 menu_loot() — the autopick arm sums in_container()'s
    // results (`n_looted += res`), but the item-menu and lone just-picked arms
    // set `n_looted = n` (the number SELECTED) before inserting anything, so a
    // selection in_container() refuses (e.g. the container itself: "That would
    // be an interesting topological exercise.") still returns ECMD_TIME.
    let n = autopick ? 0 : chosen.length;
    if (autopick || lone) {
        for (const obj of chosen) {
            if (!game._pickup.current_container) break;
            const res = await in_container(obj);
            if (res < 0) break;
            if (autopick) n += res;
        }
    } else {
        for (const pick of chosen) {
            if (!game._pickup.current_container) break;
            if (!await loot_pick(pick, in_container)) break;
        }
    }
    game._pickup.current_container = saved;
    return n;
}

// C ref: apply.c doapply()'s SACK/OILSKIN_SACK/BAG_OF_HOLDING arm —
// use_container(&obj, TRUE, FALSE) on a CARRIED container.
export async function use_container_held(obj) {
    return await use_container(obj, false);
}

// C ref: lock.c pick_lock() — autounlock box branch (rx/container supplied, so
// no direction prompt; `pick` is Null, i.e. lock.c's dummypick, when only
// AUTOUNLOCK_UNTRAP is set and no key is carried).  AUTOUNLOCK_UNTRAP offers
// "Check <box> for a trap?" first; AUTOUNLOCK_APPLY_KEY prompts "Unlock it with
// <yname(tool)>?"; on 'y' it starts the lock-picking occupation.  Success
// chance (box branch): LOCK_PICK 4*DEX+25*rogue, SKELETON_KEY 75+DEX,
// CREDIT_CARD DEX+20*rogue, halved if cursed.  Returns 1 (PICKLOCK_DID_
// SOMETHING) on 'y', 0 (PICKLOCK_DID_NOTHING, no time passes), or -1
// (PICKLOCK_LEARNED_SOMETHING: every box declined).
async function pick_lock_box(pick, box) {
    const picktyp = pick ? pick.otyp : STRANGE_OBJECT;
    // C ref: lock.c pick_lock():380 — resume an interrupted attempt first.
    if (pick) {
        const resumed = await (await import('./cmd.js')).pick_lock_resume(pick);
        if (resumed !== null) return resumed;
    }
    if (await (await import('./cmd.js')).pick_lock_unusable(pick)) return 0; // PICKLOCK_DID_NOTHING
    const { yname, ysimple_name, ynq } = await import('./invent.js');
    const autounlock = game.flags?.autounlock ?? 2;
    // ynq(): the "Hmmm... turns out to be locked." topline is still pending, so
    // it is paged with --More-- before the first prompt is drawn.
    game._yn_need_more = true;
    let c;
    if ((autounlock & 1) /* AUTOUNLOCK_UNTRAP */
        && await (await import('./trap.js')).could_untrap(false, true)
        && (c = box.tknown ? (box.otrapped ? 'y' : 'n')
                           : await ynq(safe_qbuf('Check ', ' for a trap?', box, yname, ysimple_name, 'this'))) !== 'n') {
        if (c === 'q')
            return 0; // PICKLOCK_DID_NOTHING
        return await (await import('./trap.js')).untrap_container(box); // even if no trap found
    } else if (autounlock & 2) { // AUTOUNLOCK_APPLY_KEY
        if (c !== undefined) game._yn_need_more = false; // the answered 'n' is not a pending message
        c = 'q';
        if (pick) {
            // C ref: lock.c:560 yname(pick) -- "your lock pick", "your credit card named Fido".
            c = await y_n(`Unlock it with ${yname(pick)}?`, 'ynq\x1b', 'q');
        }
        if (c !== 'y')
            return 0; // PICKLOCK_DID_NOTHING (c == 'q'/'n'/ESC)
    } else {
        // "There is <a box> here; <verb> <it|its lock>?"  (the box is locked here)
        const it = picktyp !== LOCK_PICK;
        const verb = it ? 'unlock' : 'pick';
        if (c !== undefined) game._yn_need_more = false;
        const qbuf_box = safe_qbuf('There is ', ` here; ${verb} ${it ? 'it' : 'its lock'}?`, box, obj_doname, ansimpleoname, 'a box');
        box.lknown = 1; /* C sets lknown after naming the box, so the prompt omits "locked" */
        c = await ynq(qbuf_box);
        if (c !== 'y')
            return c === 'q' ? 0 : -1; // 'n': decided against all boxes (PICKLOCK_LEARNED_SOMETHING)
    }
    if (box.obroken) {
        await pline(`You can't fix its broken lock with ${pick ? ansimpleoname(pick) : 'a strange object'}.`);
        return -1;
    }
    if (pick?.oartifact && !await touch_artifact(pick, game.u)) return 1;
    if (pick && !await (await import('./extensions.js')).extensionPickLock(pick, box, game.u.ux, game.u.uy)) return 0;

    const isRogue = (game.urole?.mnum === PM_ROGUE);
    let ch;
    switch (picktyp) {
    case CREDIT_CARD:  ch = ACURR(A_DEX) + 20 * (isRogue ? 1 : 0); break;
    case LOCK_PICK:    ch = 4 * ACURR(A_DEX) + 25 * (isRogue ? 1 : 0); break;
    case SKELETON_KEY: ch = 75 + ACURR(A_DEX); break;
    default:           ch = 0;
    }
    if (box.cursed) ch = Math.trunc(ch / 2);

    // C: svc.context.move = 0; gx.xlock.{box,chance,picktyp,usedtime,magic_key}.
    // The move loop then runs picklock() each turn (do_occupation).
    game.xlock = {
        box,
        door: null,
        chance: ch,
        picktyp,
        usedtime: 0,
        magic_key: is_magic_key(game.u, pick),
    };
    game._picklock_box = box;
    game.occupation_txt = lock_action(game.xlock); // set_occupation(picklock, lock_action(), 0)
    return 1; // PICKLOCK_DID_SOMETHING — a turn elapses
}

// C ref: pickup.c do_loot_cont():2088 — one container: locked -> announce the
// lock, then act on flags.autounlock: pick an unlocking tool (AUTOUNLOCK_APPLY_KEY)
// and/or offer the trap check (AUTOUNLOCK_UNTRAP) via pick_lock(), or queue
// #force (AUTOUNLOCK_FORCE) for a lone container; unlocked -> use_container().
async function do_loot_one(box, more_containers, ccount = 1) {
    if (box.olocked) {
        const { the } = await import('./objnam.js');
        if (box.lknown) await pline(`${The(xname(box))} is locked.`);
        else await pline(`Hmmm, ${the(xname(box))} turns out to be locked.`);
        box.lknown = 1;
        const autounlock = game.flags?.autounlock ?? 2;
        if (autounlock) {
            // if both the untrap and apply_key bits are set, the untrap attempt is
            // made first but unlocktool is set up in case "check for trap?" is declined
            let unlocktool = null;
            if (((autounlock & 2) && (unlocktool = autokey(true))) || (autounlock & 1)) {
                const r = await pick_lock_box(unlocktool, box);
                return r ? 1 : 0;
            }
            if ((autounlock & AUTOUNLOCK_FORCE) && ccount === 1 && u_have_forceable_weapon()) {
                // single container, and we could #force it open: doforce asks for confirmation
                const { cmdq_add_ec } = await import('./cmd.js');
                const { CQ_CANNED } = await import('./const.js');
                cmdq_add_ec(CQ_CANNED, 'doforce');
                game._pickup.abort_looting = true;
            }
        }
        // no unlocking tool -> nothing further; no time passes.
        return 0;
    }
    box.lknown = 1;
    // C ref: pickup.c do_loot_cont() — a bag of tricks passes Is_container();
    // looting it wakes the teeth instead of opening a menu.
    if (box.otyp === BAG_OF_TRICKS_OTYP) {
        const { xname: xnameLoot, the: theLoot } = await import('./objnam.js');
        const { Maybe_Half_Phys, losehp } = await import('./zap.js');
        const { makeknown } = await import('./invent.js');
        await pline(`You carefully open ${theLoot(await xnameLoot(box))}...`);
        await pline('It develops a huge set of teeth and bites you!');
        const tmp = rnd(10);
        await losehp(Maybe_Half_Phys(tmp), 'carnivorous bag', KILLED_BY_AN);
        makeknown(BAG_OF_TRICKS_OTYP);
        game._pickup = game._pickup || {};
        game._pickup.abort_looting = true;
        return 1; // ECMD_TIME
    }
    return await use_container(box, more_containers);
}

// C ref: pickup.c doloot_core():2237 — the ">1 container" PICK_ANY "Loot which
// containers?" menu.  Returns the picked {letter,obj,...} items, [] when
// confirmed with nothing picked, or null on ESC.
async function loot_containers_menu(boxes) {
    const items = [];
    let menu_ch = 'a';
    for (const box of boxes) {
        items.push({ letter: menu_ch, obj: box, selected: false, skipinvert: false,
                     desc: obj_doname(box) });
        menu_ch = nextMenuCh(menu_ch);
    }
    const buildLines = () => {
        const lines = [{ text: 'Loot which containers?', ...menuHeadStyle() }, { text: '' }];
        for (const it of items) lines.push({ text: menuItemLine(it) });
        return lines;
    };
    return await run_pickany_menu(items, buildLines);
}

// C ref: pickup.c doloot()/doloot_core().  Floor container(s) under the hero:
// locked -> announce the lock, then attempt the default autounlock
// (AUTOUNLOCK_APPLY_KEY): pick an unlocking tool and run pick_lock(); unlocked
// -> use_container().  A Confused hero instead drops old loot (reverse_loot)
// or simply fumbles; Blind and gloveless, a cockatrice corpse here is fatal
// before any container prompt; a grave here (with no container on it) can't
// be looted without digging it up; failing all of that, an adjacent monster
// may still be looted directionally (loot_mon(), e.g. saddle removal).
// C ref: pickup.c doloot():2166 — arms loot_reset_justpicked around the core.
async function doloot() {
    set_loot_reset_justpicked(true);
    const res = await doloot_core();
    set_loot_reset_justpicked(false);
    return res;
}

async function doloot_core() {
    game._pickup = game._pickup || {};
    game._pickup.abort_looting = false; // C ref: pickup.c doloot_core():2192
    // C ref: pickup.c doloot_core():2194 — check_capacity((char *) 0) runs
    // FIRST: an Overtaxed hero "can't do that while carrying so much stuff"
    // and no turn passes (so the container prompts never appear).
    {
        const { check_capacity } = await import('./invent.js');
        if (await check_capacity()) return 0; // ECMD_OK
    }
    // C ref: pickup.c doloot():2198 — a handless polyform can't loot at all;
    // skipping this opened the container menu and ate keystrokes C hands to
    // the command parser.  Only consult the form while polymorphed (every
    // player monster has hands, so C's answer is FALSE either way).
    const ydata = game.u?.Upolyd ? (game.u?.data || null) : null;
    if (ydata && nohands(ydata)) {
        await pline('You have no hands!');
        return 0; // ECMD_OK
    }
    const u = game.u;
    // C ref: pickup.c doloot_core():2202 — a Confused hero either "loots" old
    // dropped items (reverse_loot) or the whole attempt fizzles; both cost the
    // turn ordinary looting would.
    if ((u?.uprops?.Confusion || 0) > 0) {
        if (rn2(6) && await reverse_loot()) return 1; // ECMD_TIME
        if (rn2(2)) {
            await pline('Being confused, you find nothing to loot.');
            return 1; // ECMD_TIME (costs a turn)
        }
        // else fall through to normal looting
    }

    let timepassed = 0;
    let c = -1;
    let underfoot = true;
    const cc = { x: u.ux, y: u.uy };
    // C ref: pickup.c doloot_core() `lootcont:` — the containers on square cc.
    // Returns null to fall into `lootmon:`, else the command's result.
    const lootcont = async () => {
        const boxes = floor_boxes_at(cc.x, cc.y);
        if (boxes.length > 0) {
            // C ref: pickup.c doloot_core():2218 — cannot reach the floor, deep
            // water/lava underfoot, no limbs or no free hand: no turn passes.
            if (!(await able_to_loot(cc.x, cc.y, true))) return 0; // ECMD_OK
            // C ref: pickup.c doloot_core():2223 — blind and gloveless, touching a
            // cockatrice corpse here is fatal before any container prompt appears.
            if (Blind() && !game.uarmg) {
                for (const nobj of objects_at(cc.x, cc.y)) {
                    if (nobj.otyp === CORPSE && will_feel_cockatrice(nobj, false)) {
                        await feel_cockatrice(nobj, false);
                        return 1; // ECMD_TIME
                    }
                }
            }
            if (boxes.length > 1) {
                const picks = await loot_containers_menu(boxes);
                if (picks === null) {
                    // ESC: C's select_menu returns -1 here, which is `!= 0`, so C
                    // still sets c = 'y' and skips the "nothing to loot" fallback.
                    // tty_dismiss_nhwindow() tears the corner menu down.
                    await dismiss_invent_screen();
                    c = 'y';
                } else if (picks.length > 0) {
                    const n = picks.length;
                    for (let i = 0; i < n; i++) {
                        timepassed |= await do_loot_one(picks[i].obj, i + 1 < n, boxes.length);
                        // chest trap or magic bag explosion or <esc>
                        if (game._pickup?.abort_looting) return timepassed ? 1 : 0;
                    }
                    c = 'y';
                } else {
                    // confirmed with nothing picked (picks === []): destroy_nhwindow(win)
                    // tears the menu down; c stays -1 and C falls through to the
                    // mon_beside/"nothing to loot" tail below.
                    await dismiss_invent_screen();
                }
            } else {
                timepassed |= await do_loot_one(boxes[0], false);
                // chest trap or magic bag explosion or <esc>
                if (game._pickup?.abort_looting) return timepassed ? 1 : 0;
                c = 'y';
            }
        } else if (IS_GRAVE(game.level?.at?.(cc.x, cc.y)?.typ)) {
            await pline('You need to dig up the grave to effectively loot it...');
        }
        return null;
    };

    // C ref: pickup.c doloot_core():2213 — `if (iflags.menu_requested) goto
    // lootmon;`: the 'm' prefix skips the containers underfoot and asks for a
    // direction first (choosing '.' comes back to `lootcont:` below).
    let skipcont = !!game.iflags?.menu_requested;
    for (;;) {
        if (!skipcont) {
            const res = await lootcont();
            if (res !== null) return res;
        }
        skipcont = false;

        // C ref: pickup.c doloot_core():2295 lootmon: — "3.3.1 introduced
        // directional looting for some things."  mon_beside() finds a monster in
        // the 3x3 box; get_adjacent_loc()'s getdir() EATS the following keystroke
        // regardless of what's found there.
        if (c !== 'y' && (mon_beside(u.ux, u.uy) || game.iflags?.menu_requested)) {
            const { getdir } = await import('./cmd.js');
            const dir = await getdir('Loot in what direction?');
            if (!dir) { await pline('Never mind.'); return 0; }
            cc.x = u.ux + dir.dx;
            cc.y = u.uy + dir.dy;
            if (!isok(cc.x, cc.y)) { await pline('Invalid loot location'); return 0; }
            underfoot = (cc.x === u.ux && cc.y === u.uy);
            if (underfoot && has_container_at(cc.x, cc.y))
                continue; // goto lootcont
            // C ref: pickup.c:2304-2307. Looking for loot overhead spends a
            // turn even when there is nothing there, before testing monsters.
            if (dir.dz < 0) {
                await pline(`You don't find anything to loot on the ${ceiling(cc.x, cc.y)}.`);
                return 1;
            }

            const mtmp = m_at(cc.x, cc.y);
            let looted_mon = false;
            const passed_info = { value: 0 };
            const prev_loot = { value: false };
            if (mtmp) {
                timepassed = await loot_mon(mtmp, passed_info, prev_loot);
                if (timepassed) looted_mon = true;
            }
            const stunned = (u?.uprops?.Stun || 0) > 0 || !!u?.formprops?.Stunned;
            const confused = (u?.uprops?.Confusion || 0) > 0;
            if (confused || stunned) timepassed = 1;

            if (!looted_mon) {
                if (!underfoot && has_container_at(cc.x, cc.y)) {
                    if (mtmp) {
                        await pline(`You can't loot anything ${passed_info.value ? 'else ' : ''}`
                                    + `there with ${mon_nam(mtmp)} in the way.`);
                        return timepassed ? 1 : 0;
                    }
                    await pline('You have to be at a container to loot it.');
                } else {
                    await pline(`You don't find anything ${(passed_info.value || prev_loot.value) ? 'else ' : ''}`
                                + `${!underfoot ? 't' : ''}here to loot.`);
                    return timepassed ? 1 : 0;
                }
            }
        } else if (c !== 'y' && c !== 'n') {
            await pline(`You don't find anything ${underfoot ? 'here' : 'there'} to loot.`);
        }
        return timepassed ? 1 : 0;
    }
}

// C ref: lock.c picklock() — the lock-picking occupation, run each turn from the
// move loop (do_occupation).  Returns 1 while still busy (keep the occupation),
// 0 when finished (success, give-up, or the target/hero moved).
export async function picklock() {
    const u = game.u;
    const xl = game.xlock;
    const { extensionDoorMessage } = await import('./extensions.js');
    const doorText = (action, message) => xl?.door
        ? extensionDoorMessage(u.ux+(u.dx|0),u.uy+(u.dy|0),action,'lock',message) : message;
    if (!xl || (!xl.box && !xl.door)) {
        game._picklock_box = null;
        game.xlock = null;
        return 0;
    }

    if (xl.box) {
        // C lock.c:70-74 — you or the floor box moved.
        if (xl.box.where !== OBJ_FLOOR || xl.box.ox !== u.ux || xl.box.oy !== u.uy) {
            game._picklock_box = null;
            game.xlock = null;
            return 0;
        }
    } else {
        // C lock.c:75-90 — this occupation remains attached to the same
        // adjacent door, and stops before drawing when the door is no longer
        // valid for locking.
        const door = xl.door;
        const dx = u.dx | 0, dy = u.dy | 0;
        if (game.level?.at(u.ux + dx, u.uy + dy) !== door) {
            game._picklock_box = null;
            game.xlock = null;
            return 0;
        }
        switch (door.doormask) {
        case D_NODOOR:
            await pline(await doorText('is_doorway','This doorway has no door.'));
            game._picklock_box = null;
            game.xlock = null;
            return 0;
        case D_ISOPEN:
            await pline(await doorText('is_open','You cannot lock an open door.'));
            game._picklock_box = null;
            game.xlock = null;
            return 0;
        case D_BROKEN:
            await pline(await doorText('is_broken','This door is broken.'));
            game._picklock_box = null;
            game.xlock = null;
            return 0;
        }
    }

    // C lock.c:92-96.  `nohands()` only applies to a polymorphed hero here
    // (every player monster has hands).
    const ydata = u?.Upolyd ? (u.data || null) : null;
    if (xl.usedtime++ >= 50 || (ydata && nohands(ydata))) {
        await update_topl(await doorText('gave_up',`You give up your attempt at ${lock_action(xl)}.`));
        exercise(A_DEX, true); // even if you don't succeed
        game._picklock_box = null;
        game.xlock = null;
        return 0;
    }

    // C lock.c:98 — every occupation turn rolls this percentage check.
    if (rn2(100) >= xl.chance)
        return 1;

    // C lock.c:101-136 — using the Master Key of Thievery finds traps if its
    // bless/curse state is adequate (checked when setting up xlock.magic_key).
    if ((xl.door ? (xl.door.doormask & D_TRAPPED) !== 0 : !!xl.box.otrapped)
        && xl.magic_key) {
        xl.chance += 20; /* less effort needed next time */
        if (!xl.door) {
            if (!xl.box.tknown)
                await pline('You find a trap!');
            xl.box.tknown = 1;
        }
        if (await y_n('Do you want to try to disarm it?') === 'y') {
            let what, alreadyunlocked;
            /* disarming while using magic key always succeeds */
            if (xl.door) {
                xl.door.doormask &= ~D_TRAPPED;
                what = 'door';
                alreadyunlocked = !(xl.door.doormask & D_LOCKED);
            } else {
                xl.box.otrapped = 0;
                xl.box.tknown = 0;
                what = (xl.box.otyp === CHEST) ? 'chest' : 'box';
                alreadyunlocked = !xl.box.olocked;
            }
            await pline(await doorText('disarmed',`You succeed in disarming the trap.  The ${what} is still ${alreadyunlocked ? 'un' : ''}locked.`));
            exercise(A_WIS, true);
        } else {
            await pline(await doorText('stopped',`You stop ${lock_action(xl)}.`));
            exercise(A_WIS, false);
        }
        game._picklock_box = null;
        game.xlock = null;
        return 0;
    }

    await pline(await doorText('picked',`You succeed in ${lock_action(xl)}.`));
    if (xl.door) {
        const door = xl.door;
        const x = u.ux + (u.dx | 0), y = u.uy + (u.dy | 0);
        if (door.doormask & D_TRAPPED) {
            await (await import('./cmd.js')).b_trapped('door', true, {x, y, command: 'lock'});
            door.doormask = D_NODOOR;
            (await import('./vision.js')).unblock_point(x, y);
            if ((await import('./shkroom.js')).in_rooms(x, y, SHOPBASE)[0])
                await (await import('./shk.js')).add_damage(x, y, SHOP_DOOR_COST);
        } else if (door.doormask & D_LOCKED) {
            door.doormask = D_CLOSED;
        } else {
            door.doormask = D_LOCKED;
        }
        newsym(x, y);
    } else {
        xl.box.olocked = !xl.box.olocked;
        xl.box.lknown = 1;
        if (xl.box.otrapped) {
            const { chest_trap } = await import('./trap.js');
            const { FINGER } = await import('./const.js');
            await chest_trap(xl.box, FINGER, false); /* C lock.c:154 */
        }
    }
    exercise(A_DEX, true);
    game._picklock_box = null;
    game.xlock = null;
    return 0;
}

// C ref: obj.h is_weptool() / lock.c:660 u_have_forceable_weapon().
const WEAPON_CLASS_OC = 2, TOOL_CLASS_OC = 6, ROCK_CLASS_OC = 14;
const P_DAGGER_SK = 1, P_FLAIL_SK = 13, P_LANCE_SK = 19; // skills.h
function is_weptool_obj(o) {
    return !!o && o.oclass === TOOL_CLASS_OC && (objects[o.otyp]?.oc_skill ?? 0) !== 0;
}
function u_have_forceable_weapon() {
    const uwep = game.uwep;
    if (!uwep) return false;
    const sk = objects[uwep.otyp]?.oc_skill ?? 0;
    if ((uwep.oclass === WEAPON_CLASS_OC || is_weptool_obj(uwep))
        ? (sk < P_DAGGER_SK || sk === P_FLAIL_SK || sk > P_LANCE_SK)
        : uwep.oclass !== ROCK_CLASS_OC)
        return false;
    return true;
}

// C ref: include/obj.h is_blade()/is_pick() — the picktyp selector for #force.
// P_DAGGER..P_SABER is the blade span of skills.h; a pick-axe is excluded (it's
// a separate WEAPON/TOOL test), even though its oc_skill falls outside that
// range anyway.  Used to be hardcoded to 0 because the one recorded #force
// wielded a dwarvish spear; every blade-wielding hero took the wrong forcelock
// branch.
const P_SABER_SK = 9, P_PICK_AXE_SK = 4; // skills.h
function is_blade_obj(o) {
    if (!o || o.oclass !== WEAPON_CLASS_OC) return false;
    const sk = objects[o.otyp]?.oc_skill ?? 0;
    return sk >= P_DAGGER_SK && sk <= P_SABER_SK;
}
function is_pick_obj(o) {
    if (!o || (o.oclass !== WEAPON_CLASS_OC && o.oclass !== TOOL_CLASS_OC)) return false;
    return (objects[o.otyp]?.oc_skill ?? 0) === P_PICK_AXE_SK;
}
// C ref: include/obj.h greatest_erosion(otmp) — max(oeroded, oeroded2).
function greatest_erosion(o) {
    const a = o?.oeroded | 0, b = o?.oeroded2 | 0;
    return a > b ? a : b;
}

// C ref: lock.c doforce().  Prompts "There is <a locked box> here; force its
// lock? [ynq] (q)" for each Is_box() on the square; on 'y' announces the
// pry/bash line and begins the forcelock occupation (which elapses game turns
// via the move loop).
async function doforce() {
    const uwep = game.uwep;
    // C ref: lock.c doforce():684 — u.uswallow short-circuit.
    if (game.u?.uswallow) {
        await pline("You can't force anything from inside here.");
        return 0;
    }
    // C ref: lock.c:694 — the You_cant() phrase depends on WHY the weapon is
    // unusable; the no-weapon case reads "when not wielding a" (this always
    // said "without a proper", which is only the wrong-object-class wording).
    if (!u_have_forceable_weapon()) {
        const use_plural = !!(uwep && (uwep.quan || 1) > 1);
        const why = !uwep ? 'when not wielding a'
            : (uwep.oclass !== WEAPON_CLASS_OC && !is_weptool_obj(uwep))
                ? (use_plural ? 'without proper' : 'without a proper')
                : (use_plural ? 'with those' : 'with that');
        await pline(`You can't force anything ${why} weapon${use_plural ? 's' : ''}.`);
        return 0;
    }
    // C ref: lock.c doforce():702 -- !can_reach_floor(TRUE) -> cant_reach_floor(u.ux, u.uy, FALSE, TRUE, FALSE)
    // and no turn: levitation, an engulfer, or a rider without Basic riding skill can't get at a box on the floor.
    {
        const { can_reach_floor, cant_reach_floor } = await import('./engrave.js');
        if (!can_reach_floor(true)) {
            await cant_reach_floor(game.u.ux, game.u.uy, false, true, false);
            return 0;
        }
    }

    const picktyp = (is_blade_obj(uwep) && !is_pick_obj(uwep)) ? 1 : 0;
    // C ref: lock.c doforce():726 — an interrupted force resumes where it left
    // off (same weapon kind) instead of re-prompting; the accumulated usedtime
    // carries over, so the 50-turn give-up budget is shared.
    const xl = game.xlock;
    if (xl && xl.usedtime && xl.box && picktyp === xl.picktyp) {
        await update_topl('You resume your attempt to force the lock.');
        game._force_box = xl.box;
        return 1;
    }
    if (game.xlock) game.xlock.box = null;   // C ref: lock.c doforce():715 `gx.xlock.box = 0` only -- usedtime/door survive so a later pick resumes

    let chosen = null;
    for (const box of floor_lockboxes_here()) {
        if (box.obroken || !box.olocked) {
            // C forces lknown=0 across doname() so the message isn't worded
            // redundantly ("a locked large box ... already unlocked"), then sets
            // it: the player has now learned the lock state either way.
            box.lknown = 0;
            await pline(`There is ${obj_doname(box)} here, but its lock is already ${box.obroken ? 'broken' : 'unlocked'}.`);
            box.lknown = 1;
            continue;
        }
        // C ref: lock.c doforce() — safe_qbuf(..., otmp, doname, ...) is built
        // BEFORE `otmp->lknown = 1`, so a box whose lock state the hero has not
        // learned yet is still just "a chest" in the question; only a box that
        // was already lknown reads "a locked chest".
        /* C ref: lock.c doforce() safe_qbuf(qbuf, "There is ", " here; force its lock?", otmp, doname, ansimpleoname, "a box") */
        const qbuf = safe_qbuf('There is ', ' here; force its lock?', box, obj_doname, ansimpleoname, 'a box');
        box.lknown = 1;   /* set before ynq(), so 'n'/'q' still learns it */
        const c = await yn_function(qbuf, 'ynq', 'q', true);
        if (c === 'q') return 0;
        if (c === 'n') continue;
        // update_topl (not plain pline) so the message is left in NEED_MORE
        // state — the forcelock occupation's first message then pages it with
        // "--More--".
        await update_topl(picktyp
            ? `You force ${force_yname(uwep)} into a crack and pry.`
            : `You start bashing it with ${force_yname(uwep)}.`);
        // Begin the forcelock occupation (set_occupation(forcelock,...)).  C
        // ref: lock.c doforce(): chance = objects[uwep->otyp].oc_wldam * 2.
        // The forcelock() occupation then runs each turn from the move loop
        // (do_occupation), which checks rn2(100) >= chance.
        game.xlock = { box, chance: oc_wldam(uwep.otyp) * 2, picktyp, usedtime: 0, magic_key: false };
        chosen = box;
        break;
    }
    if (chosen) game._force_box = chosen;
    else await pline('You decide not to force the issue.');
    return 1; // ECMD_TIME — a turn elapses (the move loop advances monsters)
}

// yname for the wielded weapon in the force message: "your <weapon>".  The
// base type name comes from the objects table (objclass.h oc_name).
function force_yname(uwep) {
    // objects[].name is the bare oc_name; C's yname() -> xname() carries the
    // artifact/called name ("your Sting", "your +1 war hammer").
    if (uwep == null) return 'your weapon';
    return `your ${xname(uwep)}`;
}

// C ref: lock.c chest_shatter_msg(otmp) — message for a forced-open chest's
// destroyed contents.  Disposition depends on oc_material (a PAPER spellbook
// "is torn to shreds"); the name is the *blind* unidentified singular, e.g.
// "spellbook".  Potions instead announce "You see a <potion> shatter!".
// C ref: objclass.h material enum — WAX=2 VEGGY=3 FLESH=4 PAPER=5 WOOD=8 GLASS=19.
const MAT_WAX = 2, MAT_VEGGY = 3, MAT_FLESH = 4, MAT_PAPER = 5, MAT_WOOD = 8, MAT_GLASS = 19;
function chest_shatter_disposition(material) {
    switch (material) {
    case MAT_PAPER: return 'is torn to shreds';
    case MAT_WAX:   return 'is crushed';
    case MAT_VEGGY: return 'is pulped';
    case MAT_FLESH: return 'is mashed';
    case MAT_GLASS: return 'shatters';
    case MAT_WOOD:  return 'splinters to fragments';
    default:        return 'is destroyed';
    }
}
async function chest_shatter_msg(otmp) {
    const ocl = objects[otmp.otyp];
    if (otmp.oclass === 8 /*POTION_CLASS*/) {
        // C ref: lock.c chest_shatter_msg(): You("%s %s shatter!", Blind ? "hear" : "see", an(bottlename()));
        // then potionbreathe(otmp) (breathless()/haseyes() are true for every modelled form).
        const P = await import('./potion.js');
        await update_topl(`You ${Blind() ? 'hear' : 'see'} ${an(P.bottlename())} shatter!`);
        await P.potionbreathe_hero(otmp);
        return;
    }
    // C ref: lock.c:1290-1293 — `thing = singular(otmp, xname)` with HBlinded = 1
    // (BBlinded = 0): the name is read without the hero seeing (observe_object
    // is skipped), so a never-seen gem is "gem", a wand "wand", ...
    const { singular, xname } = await import('./objnam.js');
    const u = game.u;
    const save_HBlinded = u.blinded;
    u.blinded = 1;
    const thing = singular(otmp, xname);
    u.blinded = save_HBlinded;
    const disposition = chest_shatter_disposition(ocl?.material);
    // An(thing): capitalised indefinite article.
    const withart = an(thing);
    await update_topl(`${withart[0].toUpperCase()}${withart.slice(1)} ${disposition}!`);
}

// C ref: lock.c breakchestlock(): bill a broken lock without its contents,
// or spill and shatter contents when #force destroys the box.
export async function breakchestlock(box, destroyit) {
    if (!destroyit) {
        const contents = box.cobj;
        box.cobj = [];
        const { costly_alteration } = await import('./shk.js');
        const { COST_BRKLCK } = await import('./const.js');
        await costly_alteration(box, COST_BRKLCK);
        box.cobj = contents;
        box.olocked = 0; box.obroken = 1; box.lknown = 1;
        if (objects[box.otyp]?.mod_box)
            await (await import('./extensions.js')).extensionObjectEvent(box, 'broken');
        return;
    }
    const u = game.u;
    const { costly_spot, stolen_value } = await import('./shk.js');
    const { shop_keeper } = await import('./shkroom.js');
    const shkp = ((u.ushops || [])[0] && costly_spot(u.ux, u.uy))
        ? shop_keeper(u.ushops[0]) : null;
    const costly = !!shkp, peaceful_shk = costly && !!shkp.mpeaceful;
    let loss = 0;
    const { the } = await import('./objnam.js');
    const { xname } = await import('./invent.js');
    await update_topl(`In fact, you've totally destroyed ${the(xname(box))}.`);
    /* Put the contents on ground at the hero's feet. */
    while (box.cobj && box.cobj.length) {
        const otmp = box.cobj[0];
        otmp.where = OBJ_CONTAINED;
        otmp.ocontainer = box;
        obj_extract_self(otmp);
        const isPotion = otmp.oclass === 8 /*POTION_CLASS*/;
        if (!rn2(3) || isPotion) {
            await chest_shatter_msg(otmp);
            if (costly)
                loss += await stolen_value(otmp, u.ux, u.uy, peaceful_shk, true);
            // single-quantity item is freed (destroyed).
            if (otmp.quan === 1) {
                continue; // obfree: gone
            }
            // multi-quantity: useup one, the rest fall to the floor.
            otmp.quan -= 1;
            otmp.owt = weight(otmp);
        }
        if (box.otyp === ICE_BOX_OTYP && otmp.otyp === CORPSE) {
            const { start_corpse_timeout } = await import('./mkobj.js');
            otmp.age = game.moves - otmp.age; /* actual age */
            start_corpse_timeout(otmp);
        }
        place_object(otmp, u.ux, u.uy);
        stackobj(otmp);
    }
    if (costly)
        loss += await stolen_value(box, u.ux, u.uy, peaceful_shk, true);
    if (loss)
        await update_topl(`You owe ${loss} ${currency(loss)} for objects destroyed.`);
    delobj(box);
}

// C ref: lock.c forcelock() — the #force occupation, run each turn from the move
// loop.  Returns 1 while still busy (keep the occupation), 0 when finished.
export async function forcelock() {
    const u = game.u;
    const xl = game.xlock;
    if (!xl || !xl.box) { game._force_box = null; game.xlock = null; return 0; }

    // you or the box moved -> abort (usedtime = 0).
    if (xl.box.ox !== u.ux || xl.box.oy !== u.uy) {
        game._force_box = null; game.xlock = null; return 0;
    }
    // give-up check (usedtime >= 50 || no weapon).
    if (xl.usedtime++ >= 50 || !game.uwep) {
        await update_topl('You give up your attempt to force the lock.');
        if (xl.usedtime >= 50) await exercise(xl.picktyp ? A_DEX : A_STR, true);
        game._force_box = null; game.xlock = null; return 0;
    }

    if (xl.picktyp) { /* blade */
        // C ref: lock.c forcelock():238.  rn2(1000 - spe) is drawn EVERY blade
        // turn (before the cursed/obj_resists short-circuits), so a blade
        // wielder's force draws one more call per turn than a blunt one;
        // obj_resists() adds its own rn2(100) only when the first two tests
        // pass.  For a +0 weapon, P(survive 50 tries) = .992^50.
        const uwep = game.uwep;
        if (rn2(1000 - (uwep.spe | 0)) > (992 - greatest_erosion(uwep) * 10)
            && !uwep.cursed && !obj_resists(uwep, 0, 99)) {
            await pline(`${(uwep.quan || 1) > 1 ? 'One of y' : 'Y'}our ${xname(uwep)} broke!`);
            useup(uwep);
            await pline('You give up your attempt to force the lock.');
            exercise(A_DEX, true);
            game._force_box = null; game.xlock = null;
            return 0;
        }
    } else {
        // blunt weapon: hammering wakes nearby monsters (lock.c forcelock()).
        const { wake_nearby } = await import('./cmd.js');
        await wake_nearby(false);
    }

    // rn2(100) >= chance -> still busy.  C ref: lock.c:244.
    if (rn2(100) >= xl.chance) return 1;

    await update_topl('You succeed in forcing the lock.');
    await exercise(xl.picktyp ? A_DEX : A_STR, true); // -> rn2(19)
    // breakchestlock(box, !picktyp && !rn2(3)).  C ref: lock.c:252.
    const destroyit = !xl.picktyp && !rn2(3);
    await breakchestlock(xl.box, destroyit && !(xl.box.oartifact && objects[xl.box.otyp]?.mod_box));
    game._force_box = null;
    game.xlock = null;
    return 0;
}

// ── #overview (C ref: dungeon.c dooverview()/show_overview(), win/tty/wintty.c
// process_menu_window's H2344_BROKEN corner-menu layout) ──
//
// Renders the plain-text (non-selectable) overview menu at the corner offset,
// waits for the dismissal key, then restores the screen the menu covered.
function render_overview_menu(lines) {
    const disp = game?.nhDisplay;
    if (!disp?.setCell) return;
    const cols = disp.cols || 80;
    // C ref: wintty.c tty_end_menu() — an item wider than the screen is cut to
    // cols - 2 characters, so no overlay text ever lands on the last column.
    for (const l of lines) if (l.text.length + 2 > cols) l.text = l.text.slice(0, cols - 2);
    let maxcol = '(end) '.length;
    for (const l of lines) maxcol = Math.max(maxcol, l.text.length + 2);
    let offx = Math.min(Math.min(82, Math.floor(cols / 2)), cols - maxcol - 1);
    if (offx < 0) offx = 0;
    /* tty_display_nhwindow(): `|| !iflags.menu_overlay` forces offx 0 */
    if ((game.flags?.menu_overlay ?? game.iflags?.menu_overlay) === false) offx = 0;
    // C ref: wintty.c:1407 process_menu_window() — `if (!cw->offx)` the menu
    // is not a corner window and term_clear_screen() blanks the whole screen.
    if (offx === 0) {
        const rows = disp.rows || 24;
        for (let r = 0; r < rows; r++)
            for (let c = 0; c < cols; c++) disp.setCell(c, r, ' ', NO_COLOR, 0);
    }
    const textCol = offx + 1;
    // C ref: wintty.c:1048,1940: clearing an EMPTY message window does
    // not erase its stale text, even when a corner menu is raised.
    if (!(game._toplinStale && game._toplinStale === game._pending_message))
        for (let c = 0; c < cols; c++) disp.setCell(c, 0, ' ', NO_COLOR, 0);
    const moreRow = lines.length;
    for (let r = 0; r <= moreRow; r++) {
        for (let c = offx; c < cols; c++) disp.setCell(c, r, ' ', NO_COLOR, 0);
    }
    for (let r = 0; r < lines.length; r++) {
        paintMenuLine(disp, textCol, r, lines[r], true);
    }
    disp.putstr(textCol, moreRow, '(end)', NO_COLOR, 0);
    // C dmore: cursor parked at offx + strlen("(end) ") + 2 = textCol + 6.
    disp.setCursor(textCol + 6, moreRow);
    return offx;
}

// C ref: dungeon.c dooverview() -> show_overview(menu_requested ? -1 : 0, 0) ->
// select_menu(win, PICK_NONE, ...): a plain display, dismissed by
// ESC/space/return.  Afterwards tty_dismiss_nhwindow()'s corner-menu path
// (docorner) repaints the area the menu covered with the real map/status;
// flush_screen(1) reproduces that.  `m^o` (why -1) is the selectable variant.
export async function dooverview() {
    await show_overview_disclosure(game.iflags?.menu_requested ? -1 : 0, 0);
    if (game.iflags) game.iflags.menu_requested = false;
    return 0;
}

// C ref: end.c disclose() 'o' query -> show_overview((how>=PANICKED)?1:2, how).
// Same corner-menu rendering as the live command, just with build_overview_lines'
// `final`/`how` params threaded through so it lists every visited level and
// (for a real death) appends the "Final resting place for you, ..." lines.
// final == -1 is dungeon.c show_overview(-1, ...), the 'm' prefix menu: every
// level listed, each "Level N:" line a PICK_ONE entry whose pick goes to
// query_annotation() for that level.
export async function show_overview_disclosure(final, how) {
    const lines = await build_overview_lines(final, how);
    if (!lines.length) return;
    if (final === -1) {
        // C ref: wintty.c tty_end_menu() — accelerators are handed out in item
        // order, restarting at 'a' on each page of min(52, rows-1) entries.
        const lmax = Math.min(52, (game.nhDisplay?.rows ?? 24) - 1);
        let menu_ch = 'a';
        lines.forEach((ln, i) => {
            if (i % lmax === 0) menu_ch = 'a';
            if (ln.lev) {
                ln.sel = menu_ch;
                menu_ch = menu_ch === 'z' ? 'A' : String.fromCharCode(menu_ch.charCodeAt(0) + 1);
            }
        });
        const m = extcmd_end_menu(lines, null);
        const picked = await extcmd_select_menu(m);
        // tty_select_menu() dismisses the window before show_overview() acts
        // on the selection.
        await dismiss_invent_screen();
        if (picked != null) {
            const it = m.pages[m.lastPage].find((x) => x.sel === picked);
            await query_annotation(it.lev);
        }
        return;
    }
    // C ref: wintty.c tty_display_nhwindow() — a menu whose maxrow reaches the
    // screen height (23+ entries, or several pages) takes the whole screen
    // (offx == 0) and is torn down with docrt() instead of docorner().
    const m = extcmd_end_menu(lines, null);
    if (m.fullscreen) {
        await extcmd_select_menu(m);
        await dismiss_invent_screen();
        return;
    }
    const offx = render_overview_menu(lines);
    // C ref: wintty.c process_menu_window() for a one-page PICK_NONE menu: only
    // the keys in `resp` (xwaitforspace) reach the switch, a digit starts a
    // count, ESC while counting just stops the count, any other accepted key
    // ends it, and ESC/Enter/space leave.
    let counting = false, count = 0n;
    for (;;) {
        let morc = await xwaitforspace(' 0123456789\x1b\n\r' + mapped_menu_cmds() + default_menu_cmds);
        morc = map_menu_cmd(morc);
        if (morc >= '0' && morc <= '9') {
            // C ref: wintty.c:1584-1586 AppendLongDigit() overflows a signed
            // long at LONG_MAX, then the next loop resets the pending count.
            count = count * 10n + BigInt(morc.charCodeAt(0) - 48);
            if (count > 0x7fffffffffffffffn) count = 0n;
            counting = count !== 0n;
            continue;
        }
        if (morc === '\x1b' && counting) { counting = false; count = 0n; continue; }
        if (morc === '\x1b' || morc === '\0' || morc === ' ') break;
        counting = false;
        count = 0n;
    }
    // C ref: wintty.c erase_menu_or_text(): a window with offx == 0 (it blanked
    // the whole screen) is torn down with docrt() + flush_screen(1), which
    // re-runs see_monsters() (fresh hallucinatory glyphs); a corner window
    // uses docorner()'s row_refresh() instead.
    if (offx === 0) await docrt_after_text();
    else await flush_screen(1);
}

// C ref: wizcmds.c:218 wiz_where() — `print_dungeon(FALSE, 0, 0)`, the
// #wizwhere dungeon-overview dump.  No RNG at all: every line is derived from
// the static dungeon model init_dungeons() already built.
export async function wiz_where() {
    if (!game.flags?.debug) {
        // C ref: cmd.c:3092 ecname_from_fn() returns extcmdlist[].ef_txt, which
        // is "wizwhere" (cmd.c:1998) with NO leading '#'.
        await pline("Unavailable command 'wizwhere'.");
        return 0;
    }
    await display_text_fullscreen(print_dungeon_lines());
    return 0;
}

// C ref: win/tty/wintty.c process_text_window() with cw->offx==0, the
// full-screen arm tty_display_nhwindow() picks once the window has at least
// ttyDisplay->rows lines.  Text starts at column 0, a page holds rows-1 lines,
// and dmore() prints "--More--" at column 1 on the row after the last text
// line.  Each page break does term_clear_screen() before the next page.
async function display_text_fullscreen(lines) {
    const disp = game.nhDisplay;
    if (!disp?.setCell) return;
    // C ref: wintty.c:1921-1922 pages pending messages before the dungeon dump.
    await (await import('./display.js')).page_topline_before_window();
    const rows = disp.rows || 24, cols = disp.cols || 80;
    const clearRow = (r) => { for (let c = 0; c < cols; c++) disp.setCell(c, r, ' ', NO_COLOR, 0); };
    const clearAll = () => { for (let r = 0; r < rows; r++) clearRow(r); };
    // tty_display_nhwindow(): offx == 0 takes the cl_eos()/term_clear_screen()
    // arm, so the map and status rows are gone for the whole window.
    clearAll();
    game._pending_message = '';

    // xwaitforspace(quitchars) — space/return dismiss the page, ESC cancels the
    // rest of the window; any other key is ignored (the frame is unchanged).
    const dmore = async (row) => {
        clearRow(row);
        disp.putstr(1, row, '--More--', NO_COLOR, 0);
        disp.setCursor(1 + '--More--'.length, row);
        for (;;) {
            game._modal_screen = 'textwin';
            const c = await nhgetch();
            if (xwaitforspace_quit(c)) { delete game._modal_screen; return c !== 27; }
        }
    };

    let n = 0;
    for (let i = 0; i < lines.length; i++) {
        if (n === rows - 1) {
            if (!(await dmore(n))) { await docrt_after_text(); return; }
            clearAll();
            n = 0;
        }
        clearRow(n);
        disp.putstr(0, n, lines[i], NO_COLOR, 0);
        n++;
    }
    await dmore(n);
    await docrt_after_text();
}

// tty_dismiss_nhwindow(): a window that covered the whole screen is torn down
// with docrt(), which repaints map + status from scratch.
async function docrt_after_text() {
    const { docrt } = await import('./display.js');
    await docrt();
    await flush_screen(1);
}

// Map extcmdlist index -> handler.  Unimplemented commands fall through to
// a no-op (no message), which keeps RNG/state untouched.
const HANDLERS = {
    // C ref: cmd.c EXTCMDLIST's self-referential `{ '#', "#", ..., doextcmd,
    // ... }` row — typing "#" as the extended-command name recurses into
    // doextcmd() again (a fresh "enter an extended command" prompt) instead
    // of no-oping.
    '#': doextcmd,
    // C ref: cmd.c EXTCMDLIST's `{ M('?'), "?", ..., doextlist, ... }` row —
    // typing "?" as the extended-command name (or "#?") shows the "Extended
    // Commands List" menu.  Was entirely missing from HANDLERS: the "?" name
    // resolved via extcmds_match() fine, but the undefined `fn` lookup made
    // doextcmd() silently no-op, so the answering keystroke(s) meant for the
    // menu leaked into rhack() as fresh commands and desynced everything
    // after.
    '?': doextlist,
    invoke: art_doinvoke,
    untrap: dountrap,
    tip: dotip,
    adjust: doorganize_extcmd,
    annotate: donamelevel,
    jump: dojump,
    levelchange: wiz_level_change,
    twoweapon: dotwoweapon,
    pray: dopray,
    chat: dochat,
    name: docallcmd,
    call: docallcmd,
    ride: doride,
    loot: doloot,
    force: doforce,
    wizwish: wiz_wish,
    saveoptions: async () => (await import('./cfgfiles.js')).do_write_config_file(),
    enhance: doenhance,
    rub: dorub,
    wipe: dowipe,
    sit: dosit,
    dip: dodip,
    offer: dosacrifice,
    genocided: dogenocided,
    vanquished: dovanquished,
    chronicle: do_gamelog,
    conduct: doconduct,
    wizgenesis: wiz_genesis,
    wizidentify: wiz_identify_extcmd,
    wizintrinsic: wiz_intrinsic,
    wizcast: dowizcast,
    overview: dooverview,
    version: doextversion,
    versionshort: doversion,
    quit: doquit_extcmd,
    polyself: wiz_polyself,
    monster: domonability_extcmd,
    turn: doturn,
    wait: dowait_extcmd,
    terrain: doterrain_extcmd,
    wizmap: wiz_map_extcmd,
    herecmdmenu: doherecmdmenu,
    wizwhere: wiz_where,
    wizmondiff: wizmondiff_extcmd,
    wizlevelport: wizlevelport_extcmd,
    droptype: doddrop_extcmd,
    movewest: () => domove_extcmd(-1, 0), movenorthwest: () => domove_extcmd(-1, -1),
    movenorth: () => domove_extcmd(0, -1), movenortheast: () => domove_extcmd(1, -1),
    moveeast: () => domove_extcmd(1, 0), movesoutheast: () => domove_extcmd(1, 1),
    movesouth: () => domove_extcmd(0, 1), movesouthwest: () => domove_extcmd(-1, 1),
    rushwest: () => runrush_extcmd(-1, 0, true), rushnorthwest: () => runrush_extcmd(-1, -1, true),
    rushnorth: () => runrush_extcmd(0, -1, true), rushnortheast: () => runrush_extcmd(1, -1, true),
    rusheast: () => runrush_extcmd(1, 0, true), rushsoutheast: () => runrush_extcmd(1, 1, true),
    rushsouth: () => runrush_extcmd(0, 1, true), rushsouthwest: () => runrush_extcmd(-1, 1, true),
    runwest: () => runrush_extcmd(-1, 0, false), runnorthwest: () => runrush_extcmd(-1, -1, false),
    runnorth: () => runrush_extcmd(0, -1, false), runnortheast: () => runrush_extcmd(1, -1, false),
    runeast: () => runrush_extcmd(1, 0, false), runsoutheast: () => runrush_extcmd(1, 1, false),
    runsouth: () => runrush_extcmd(0, 1, false), runsouthwest: () => runrush_extcmd(-1, 1, false),

    // Bare references: the underlying function's own return convention
    // already matches doextcmd()'s `res === 1 ? 1 : 0` rule with no
    // translation (either it's always 0/ECMD_OK, or its own numbers happen
    // to already be plain {0,1}).
    attributes: doattributes,
    autopickup: dotogglepickup,
    bugreport: dobugreport,
    cast: docast,
    down: dodown,
    drop: dodrop,
    engrave: doengrave,
    // C ref: cmd.c { ';', "glance", ..., doquickwhatis } -> pager.c do_look(1).
    // pager.js's own doquickwhatis()/do_look() depends on _pg.getpos, which
    // set_pager_deps() never wires up (a dead injection point, zero call
    // sites): it prints only "Pick a monster, object or location." and never
    // enters a cursor-selection loop, so the answering keystroke leaks into
    // the top-level dispatcher as a fresh command.  The raw ';' key
    // (js/cmd.js:1658) already uses the working hack.js do_farlook()/getpos()
    // for this same quick-farlook command; route "#glance" to it too, matching
    // how the sibling "whatis" entry below uses do_look_full instead of
    // pager.js's dowhatis().
    glance: do_farlook,
    help: dohelp,
    history: hmenu_dohistory,
    inventtype: itemaction_time(dotypeinv),
    kick: dokick,
    known: dodiscovered,
    knownclass: doclassdisco,
    lookatmap: lookatmap_herecmd,
    look: itemaction_time(dolook), // blind #look spends a move (invent ECMD_TIME 3)
    // C ref: options.c doset_simple()/doset() — an 'm' prefix makes each run
    // the other menu (clearing menu_requested first).
    options: async () => {
        if (game.iflags?.menu_requested) { game.iflags.menu_requested = false; return doset(); }
        return dosetSimple();
    },
    optionsfull: async () => {
        if (game.iflags?.menu_requested) { game.iflags.menu_requested = false; return dosetSimple(); }
        return doset();
    },
    perminv: doperminv,
    pickup: dopickup,
    quaff: dodrink,
    read: doread,
    redraw: doredraw,
    seeamulet: itemaction_time(dopramulet),
    seearmor: itemaction_time(doprarm),
    seerings: itemaction_time(doprring),
    seetools: itemaction_time(doprtool),
    seeweapon: itemaction_time(doprwep),
    showgold: itemaction_time(doprgold),
    showspells: dovspell,
    takeoffall: doddoremarm,
    teleport: dotelecmd,
    timeout: wiz_timeout_queue,
    up: doup,
    whatis: do_look_full,
    wizborn: doborn,
    wizbury: wiz_debug_cmd_bury,
    zap: dozap,

    // Wrapped: the function's own ECMD_* convention needs translating to
    // doextcmd()'s res===1 rule, or it needs an argument (getdir/getlin) not
    // available to a bare zero-arg call.
    // C ref: eat.c:3123, cmd.c:3819. Wielding a tin opener costs time even
    // when the subsequent tin selection returns ECMD_TIME | ECMD_CANCEL.
    apply: itemaction_time(doapply),
    close: doclose_extcmd,
    eat: doeat,
    exploremode: exploremode_extcmd,
    fight: fight_extcmd,
    fire: fire_extcmd,
    inventory: inventory_extcmd,
    lookaround: lookaround_extcmd,
    open: open_extcmd,
    pay: pay_extcmd,
    puton: puton_extcmd,
    quiver: quiver_extcmd,
    remove: doremring_extcmd,
    repeat: do_repeat_extcmd,
    reqmenu: do_reqmenu_extcmd,
    retravel: dotravel_target_extcmd,
    run: do_run_extcmd,
    rush: do_rush_extcmd,
    save: dosave_extcmd,
    search: dosearch_extcmd,
    seeall: doprinuse_extcmd,
    showtrap: doidtrap_extcmd,
    // C ref: cmd.c extcmdlist[] { C('z'), "suspend", dosuspend_core } (SUSPEND is defined in this build, so not CMD_NOT_AVAILABLE).
    suspend: dosuspend_core,
    // C ref: cmd.c extcmdlist[] { '!', "shell", dosh_core } (SHELL is defined: the recorded #? lists it).
    shell: dosh_core,
    swap: doswapweapon_extcmd,
    takeoff: dotakeoff_extcmd,
    therecmdmenu: dotherecmdmenu_extcmd,
    throw: dothrow_extcmd,
    toggle: dotoggleoption_extcmd,
    travel: dotravel_extcmd,
    undo: () => history_command('undo'),
    redo: () => history_command('redo'),
    wear: dowear_extcmd,
    whatdoes: dowhatdoes_extcmd,
    wield: dowield_extcmd,
    prevmsg: prevmsg_extcmd,

    // Wizard-mode-only (WIZMODECMD; doextcmd() already refuses these outside
    // game.flags.debug before HANDLERS is consulted).  All live in wizcmds.js:
    // a static top-level import of that file throws a TDZ error at load (same
    // class as wizmondiff_extcmd below), so each reaches its real
    // implementation via a dynamic import instead.
    debugfuzzer: debugfuzzer_extcmd,
    lightsources: lightsources_extcmd,
    migratemons: migratemons_extcmd,
    panic: panic_extcmd,
    stats: stats_extcmd,
    vision: vision_extcmd,
    wizcustom: wizcustom_extcmd,
    wizdetect: wizdetect_extcmd,
    wizdispmacros: wizdispmacros_extcmd,
    wizfliplevel: wizfliplevel_extcmd,
    wizkill: wizkill_extcmd,
    wizloaddes: wizloaddes_extcmd,
    wizloadlua: wizloadlua_extcmd,
    wizobjprobs: wizobjprobs_extcmd,
    wizmakemap: wizmakemap_extcmd,
    wizrumorcheck: wizrumorcheck_extcmd,
    wizseenv: wizseenv_extcmd,
    wizshownhuuid: wizshownhuuid_extcmd,
    wizsmell: wizsmell_extcmd,
    wiztelekinesis: wiztelekinesis_extcmd,
    wmode: wmode_extcmd,
};

// C ref: teleport.c wiz_level_tele() / js/do.js wiz_level_tele() — fully
// implemented and correctly wired to the raw ^V keypress (js/cmd.js:1418), but
// never wired into HANDLERS, so "#wizlevelport<Enter>" silently no-oped: no
// prompt drawn, and its answering keystrokes leaked into rhack() as fresh
// top-level commands.  Dynamic import of do.js: same TDZ-avoidance reason as
// wizmondiff_extcmd below.  hooked_tty_getlin is this file's own getlin hook,
// already in scope, matching the raw-key call site exactly.
async function wizlevelport_extcmd() {
    const { wiz_level_tele } = await import('./do.js');
    const res = await wiz_level_tele((q) => hooked_tty_getlin(q, null));
    // C ref: cmd.c:3814 — ECMD_OK -> reset_cmd_vars(gm.multi < 0), cancelling the
    // multi = -1 of a survived "Go to Nowhere".
    if (res !== 1) {
        const { reset_cmd_vars } = await import('./cmd.js');
        reset_cmd_vars(game.multi < 0);
    }
    return res;
}

// ── #apply .. #zap: the ~90-entry HANDLERS/EXTCMDLIST gap, found by an 8-agent
// audit of every EXTCMDLIST name absent from HANDLERS (only wizlevelport,
// droptype and the move/rush/run family above had already been fixed).  Same
// bug shape throughout: each command's real handler is fully ported and
// already exercised by its bound raw key, but was never added to this file's
// dispatch table, so "#<name><Enter>" silently no-oped and any follow-up
// keystrokes (a getobj/getdir/getlin answer) leaked into rhack() as fresh
// top-level commands.  Each wrapper mirrors its raw-key site's own ECMD_*->res
// translation exactly — the numeric ECMD_* values are NOT uniform across
// files, so read each home file's own constants, never assume.  Anything in
// js/cmd.js is reached via dynamic import only: cmd.js statically imports FROM
// this file, so the reverse static import throws a TDZ error at load (see
// wizmondiff_extcmd above); pager.js/wizcmds.js get the same treatment for
// the same reason (their own indirect edges back to cmd.js).

// C ref: lock.c doclose() — lives in cmd.js (static import would close a cycle).
async function doclose_extcmd() {
    const { doclose } = await import('./cmd.js');
    return await doclose();
}

// C ref: cmd.c:952 enter_explore_mode() — cmd.js's own ECMD_TIME=1; the
// function itself only ever returns ECMD_OK(0) in this port (its 'yes'
// confirmation path is unreachable, a pre-existing separate limitation).
async function exploremode_extcmd() {
    const { enter_explore_mode } = await import('./cmd.js');
    return (await enter_explore_mode()) === 1 ? 1 : 0;
}

// C ref: cmd.c do_fight() — the 'F' fight prefix; never returns ECMD_TIME.
async function fight_extcmd() {
    const { do_fight } = await import('./cmd.js');
    const res = await do_fight();
    return res === 1 ? 1 : 0;
}

// C ref: dothrow.c dofire() — mirrors js/cmd.js's 'f' key translation
// exactly. getdir lives in cmd.js, reached via dynamic import.
async function fire_extcmd() {
    const { getdir } = await import('./cmd.js');
    return ((await dofire(getdir)) & ECMD_TIME) ? 1 : 0;
}

// C ref: invent.c ddoinv() — mirrors js/cmd.js's 'i' key translation exactly.
async function inventory_extcmd() {
    const { getdir } = await import('./cmd.js');
    return ((await ddoinv(getdir)) & ECMD_TIME) ? 1 : 0;
}

// C ref: cmd.c dolookaround() — lives in cmd.js; own ECMD_TIME=1, but
// dolookaround() itself only ever returns ECMD_OK(0).
async function lookaround_extcmd() {
    const { dolookaround } = await import('./cmd.js');
    const res = await dolookaround();
    return res === 1 ? 1 : 0;
}

// C ref: lock.c doopen_indir(0,0) — the #open command, identical to the 'o'
// key (cmd.js:1311); doopen_indir already returns plain 1/0.
async function open_extcmd() {
    const { doopen_indir } = await import('./cmd.js');
    return await doopen_indir(0, 0);
}

// C ref: shk.c dopay() — mirrors js/cmd.js's 'p' key translation exactly
// (invent.js's own ECMD_TIME is 3, not 1).
async function pay_extcmd() {
    const res = await dopay();
    if (res & (ECMD_CANCEL | ECMD_FAIL)) game.context._getobj_cancelled = true;
    return (res & ECMD_TIME) ? 1 : 0;
}

// C ref: do_wear.c doputon() — mirrors js/cmd.js's 'P' key translation
// (invent.js's own ECMD_TIME is 3, not 1); doputon() can no longer return
// ECMD_NOTHANDLED (that raw-key guard is dead code), so no such branch here.
async function puton_extcmd() {
    return ((await doputon()) & ECMD_TIME) ? 1 : 0;
}

// C ref: wield.c doquiver_core('ready') via dowieldquiver() — mirrors
// js/cmd.js's 'Q' key translation (invent.js's own ECMD_TIME is 3).
async function quiver_extcmd() {
    return ((await dowieldquiver()) & ECMD_TIME) ? 1 : 0;
}

// C ref: do_wear.c doremring() — mirrors js/cmd.js's 'R' key translation
// (invent.js's own ECMD_TIME is 3; its ECMD_CANCEL is literally 1, so a bare
// reference would misreport a cancelled prompt as a turn spent).
async function doremring_extcmd() {
    return ((await doremring()) & ECMD_TIME) ? 1 : 0;
}

// C ref: cmd.c do_repeat() (^A) — lives in cmd.js; own ECMD_TIME=1.
async function do_repeat_extcmd() {
    const { do_repeat } = await import('./cmd.js');
    const res = await do_repeat();
    return res === 1 ? 1 : 0;
}

// C ref: cmd.c do_reqmenu() — a PREFIXCMD, never returns ECMD_TIME(1); the
// raw 'm' key instead reimplements the same logic inline (a pre-existing,
// separate duplicate-reimplementation gap, out of scope here).
async function do_reqmenu_extcmd() {
    const { do_reqmenu } = await import('./cmd.js');
    const res = await do_reqmenu();
    return res === 1 ? 1 : 0;
}

// C ref: hack.c dotravel_target() — invent.js's own ECMD_TIME is 3. The walk's
// elapsed turns (the first forced one included) were taken inline by hack.js
// travel_walk()/travel_adjacent_step(), exactly as for dotravel_extcmd() below:
// a blocked later step costs no turn in C, so only a helpless hero's leftover
// context.move may reach moveloop_core().
async function dotravel_target_extcmd() {
    const res = await dotravel_target();
    return ((res & ECMD_TIME) && game.context?.move) ? 1 : 0;
}

// C ref: cmd.c:1606 do_run() (the #run prefix, 'G') — never ported before
// this pass; js/cmd.js's do_run_prefix() (added alongside this fix) mirrors
// its sibling do_rush() exactly. Own ECMD_TIME=1, never actually returned.
async function do_run_extcmd() {
    const { do_run_prefix } = await import('./cmd.js');
    const res = await do_run_prefix();
    // Same pending-prefix state the 'G' key arms (cmd.js rhack): the next key
    // is the direction, or a bad key that leaves the prefix pending.
    if (res === 0) game.context.run_prefix = 3;
    return res === 1 ? 1 : 0;
}

// C ref: cmd.c:1590 do_rush() (the #rush prefix, 'g') — already a faithful
// port in cmd.js, just never wired into HANDLERS; own ECMD_TIME=1, never
// actually returned (do_rush is a PREFIXCMD).
async function do_rush_extcmd() {
    const { do_rush } = await import('./cmd.js');
    const res = await do_rush();
    // Same pending-prefix state the 'g' key arms (cmd.js rhack).
    if (res === 0) game.context.run_prefix = 2;
    return res === 1 ? 1 : 0;
}

// C ref: save.c dosave() — mirrors the 'S' raw-key site exactly: dosave()
// sets game.context.move itself (always to 0, since a successful save exits
// the process) and never signals time via its return value.
async function dosave_extcmd() {
    const { dosave } = await import('./save.js');
    await dosave();
    return 0;
}

// C ref: cmd.c doextcmd() invokes dosearch() without rhack()'s f_text
// occupation setup. A counted "#search" returns to the '#' prompt on its
// next repetition, unlike a counted 's' or a queued direct search command.
async function dosearch_extcmd() {
    const { dosearch } = await import('./cmd.js');
    return (await dosearch()) ? 1 : 0;
}

// C ref: invent.c doprinuse() returns ECMD_OK, but the item action picked from
// its menu is queued by itemactions() and runs as its own timed command; this
// port runs it inline, so invent.js's ECMD_TIME (3) maps to doextcmd()'s "time
// used" sentinel 1 (same translation as ddoinv_extcmd below).
async function doprinuse_extcmd() {
    const { getdir } = await import('./cmd.js');
    return ((await doprinuse(getdir)) & ECMD_TIME) ? 1 : 0;
}
function itemaction_time(fn) { return async () => (((await fn()) & ECMD_TIME) ? 1 : 0); }

// C ref: pager.c doidtrap().  pager.js has its own static import FROM cmd.js,
// which would otherwise close a new cycle back through this file, so it is
// reached dynamically.  Its result is ECMD_CANCEL or ECMD_OK: never a turn.
async function doidtrap_extcmd() {
    const { doidtrap } = await import('./pager.js');
    return await doidtrap();
}

// C ref: wield.c doswapweapon() — mirrors js/cmd.js's 'x' key translation
// (invent.js's own ECMD_TIME is 3).
async function doswapweapon_extcmd() {
    return ((await doswapweapon()) & ECMD_TIME) ? 1 : 0;
}

// C ref: do_wear.c dotakeoff() — mirrors js/cmd.js's 'T' key translation
// (invent.js's own ECMD_TIME is 3; its ECMD_CANCEL is literally 1).
async function dotakeoff_extcmd() {
    return ((await dotakeoff()) & ECMD_TIME) ? 1 : 0;
}

// C ref: cmd.c:4343 dotherecmdmenu() — lives in cmd.js; own ECMD_TIME(1)
// already matches doextcmd()'s convention.  there_cmd_menu() returns ECMD_OK
// with the chosen action (or, for an empty menu, the plain move toward the
// spot) queued on CQ_CANNED by act_on_act(); rhack() pops and runs it in a NEW
// moveloop_core() iteration, so the hero's step/turn happens here as in
// doherecmdmenu() above and ^A repeats the chosen command, not #therecmdmenu.
async function dotherecmdmenu_extcmd() {
    const { dotherecmdmenu } = await import('./cmd.js');
    const res = await dotherecmdmenu();
    if (res !== 0) return res;
    const { cmdq_pop } = await import('./invent.js');
    const { cmdq_peek } = await import('./cmd.js');
    const { CQ_CANNED, CMDQ_EXTCMD } = await import('./const.js');
    const head = cmdq_peek(CQ_CANNED);
    const fn = head && head.typ === CMDQ_EXTCMD ? HANDLERS[head.ec_entry?.ef_txt] : null;
    if (!fn) return res;
    cmdq_pop(CQ_CANNED);
    const { moveloop_input_redraw } = await import('./allmain.js');
    await moveloop_input_redraw();
    game._ext_tlist = head.ec_entry.ef_txt;
    return await fn();
}

// C ref: dothrow.c dothrow() — mirrors js/cmd.js's 't' key translation
// exactly (invent.js's own ECMD_TIME is 3; its ECMD_CANCEL is literally 1).
async function dothrow_extcmd() {
    const { getdir } = await import('./cmd.js');
    return ((await dothrow(getdir)) & ECMD_TIME) ? 1 : 0;
}

// C ref: cmd.c dotoggleoption() — lives in cmd.js; reachable via '#toggle'
// only bare (no BIND-macro param populated by this path), so it always
// returns ECMD_OK(0) — a pure pass-through wrapper.
async function dotoggleoption_extcmd() {
    const { dotoggleoption } = await import('./cmd.js');
    return await dotoggleoption();
}

// C ref: hack.c dotravel() — invent.js's own ECMD_TIME is 3.  cmd.js's '_' site
// hardcodes move=0 because hack.js travel_walk()/travel_adjacent_step() take
// every elapsed turn (the first forced one included) inline; returning the
// ECMD_TIME as move=1 made moveloop_core() run ONE MORE monster turn after the
// travel finished (fz04 step 118: C stops at turn 10, JS ran turn 11).  Only a
// helpless hero (ball drag, multi < 0) leaves context.move set for the
// moveloop to continue, so honour that and nothing else.
async function dotravel_extcmd() {
    const res = await dotravel();
    return ((res & ECMD_TIME) && game.context?.move) ? 1 : 0;
}

// C ref: do_wear.c dowear() — mirrors js/cmd.js's 'W' key translation
// exactly (invent.js's own ECMD_TIME is 3).
async function dowear_extcmd() {
    return ((await dowear()) & ECMD_TIME) ? 1 : 0;
}

// C ref: pager.c dowhatdoes() — always returns 0 (prompts for one key,
// prints its description, never spends time); pager.js has its own static
// import FROM cmd.js, so this is reached dynamically to avoid a new cycle.
async function dowhatdoes_extcmd() {
    const { dowhatdoes } = await import('./pager.js');
    return await dowhatdoes();
}

// C ref: wield.c dowield() — mirrors js/cmd.js's 'w' key translation exactly
// (invent.js's own ECMD_TIME is 3).
async function dowield_extcmd() {
    return ((await dowield()) & ECMD_TIME) ? 1 : 0;
}

// C ref: topl.c nh_doprev_message() (^P) — js/cmd.js doprev_message() ports
// the default prevmsg_window='s' single-press case (redisplay the last
// message); a repeated ^P recalling further history needs a real message-
// history ring this port doesn't implement.
async function prevmsg_extcmd() {
    const { doprev_message } = await import('./cmd.js');
    return doprev_message();
}

// C ref: wizcmds.c wiz_fuzzer() — #debugfuzzer.
async function debugfuzzer_extcmd() {
    const { wiz_fuzzer } = await import('./wizcmds.js');
    return await wiz_fuzzer();
}

// C ref: light.c:934 wiz_light_sources() — `win = create_nhwindow(NHW_MENU)`
// filled by putstr() (a corner text window, not a full-screen NHW_TEXT).  The
// function only builds the lines; invent.js tty_text_window() draws the
// NHW_MENU overlay with its "--More--" prompt.
async function lightsources_extcmd() {
    const lines = wiz_light_sources();
    const { tty_text_window } = await import('./invent.js');
    await tty_text_window(lines);
    return 0;
}

// C ref: wizcmds.c:1873 wiz_migrate_mons() — #migratemons.
async function migratemons_extcmd() {
    const { wiz_migrate_mons } = await import('./wizcmds.js');
    return await wiz_migrate_mons();
}

// C ref: wizcmds.c:534 wiz_panic() — #panic.
async function panic_extcmd() {
    const { wiz_panic } = await import('./wizcmds.js');
    return await wiz_panic();
}

// C ref: wizcmds.c:1616 wiz_show_stats() — #stats.
async function stats_extcmd() {
    const { wiz_show_stats } = await import('./wizcmds.js');
    return await wiz_show_stats();
}

// C ref: wizcmds.c:621 wiz_show_vision() — #vision.
async function vision_extcmd() {
    const { wiz_show_vision } = await import('./wizcmds.js');
    return await wiz_show_vision();
}

// C ref: wizcmds.c:1934 wiz_custom() — #wizcustom.
async function wizcustom_extcmd() {
    const { wiz_custom } = await import('./wizcmds.js');
    return await wiz_custom();
}

// C ref: wizcmds.c:229 wiz_detect() — #wizdetect (independent of the
// already-fixed raw ^E key, which uses its own static cmd.js->wizcmds.js
// import — that direction is fine; the hazard is only extcmd-handlers.js
// importing FROM wizcmds.js while cmd.js imports FROM extcmd-handlers.js).
async function wizdetect_extcmd() {
    const { wiz_detect } = await import('./wizcmds.js');
    return await wiz_detect();
}

// C ref: wizcmds.c:1705 wiz_display_macros() — #wizdispmacros.
async function wizdispmacros_extcmd() {
    const { wiz_display_macros } = await import('./wizcmds.js');
    return await wiz_display_macros();
}

// C ref: wizcmds.c:412 wiz_flip_level() — #wizfliplevel.
async function wizfliplevel_extcmd() {
    const { wiz_flip_level } = await import('./wizcmds.js');
    return await wiz_flip_level();
}

// C ref: wizcmds.c:243 wiz_kill() — #wizkill.
async function wizkill_extcmd() {
    const { wiz_kill } = await import('./wizcmds.js');
    return await wiz_kill();
}

// C ref: wizcmds.c wiz_load_splua() — #wizloaddes.
async function wizloaddes_extcmd() {
    const { wiz_load_splua } = await import('./wizcmds.js');
    return await wiz_load_splua();
}

// C ref: wizcmds.c wiz_load_lua() — #wizloadlua.
async function wizloadlua_extcmd() {
    const { wiz_load_lua } = await import('./wizcmds.js');
    return await wiz_load_lua();
}

// C ref: wizcmds.c:1498 wiz_objprobs() — #wizobjprobs.
async function wizobjprobs_extcmd() {
    const { wiz_objprobs } = await import('./wizcmds.js');
    return await wiz_objprobs();
}

// C ref: wizcmds.c wiz_makemap() — #wizmakemap.
async function wizmakemap_extcmd() {
    const { wiz_makemap } = await import('./wizcmds.js');
    return await wiz_makemap();
}

// C ref: wizcmds.c:1102 wiz_rumor_check() — the paged rumor-boundary diagnostic.
async function wizrumorcheck_extcmd() {
    const { wiz_rumor_check } = await import('./wizcmds.js');
    return await wiz_rumor_check();
}

// C ref: wizcmds.c:616 wiz_show_seenv() — #wizseenv.
async function wizseenv_extcmd() {
    const { wiz_show_seenv } = await import('./wizcmds.js');
    return await wiz_show_seenv();
}

// C ref: wizcmds.c:1438 wiz_show_nhuuid() — #wizshownhuuid.
async function wizshownhuuid_extcmd() {
    const { wiz_show_nhuuid } = await import('./wizcmds.js');
    return await wiz_show_nhuuid();
}

// C ref: wizcmds.c wiz_smell() — #wizsmell.
async function wizsmell_extcmd() {
    const { wiz_smell } = await import('./wizcmds.js');
    return await wiz_smell();
}

// C ref: wizcmds.c wiz_telekinesis() — #wiztelekinesis. Its mhurtle/hurtle
// effect is backed by inert nyi_* stand-ins (a separate, pre-existing gap);
// the position/direction-picking prompts and cancels are fully real, so
// wiring this still closes the keystroke-leak bug regardless.
async function wiztelekinesis_extcmd() {
    const { wiz_telekinesis } = await import('./wizcmds.js');
    const res = await wiz_telekinesis();
    /* C ref: cmd.c rhack():3810 — ECMD_CANCEL runs reset_cmd_vars(TRUE), which
       also zeroes multi (left negative by hurtle()'s nomul(-range)); the
       result reaches rhack() so the queued ^A entry is cleared too. */
    if (res & 0x02 /* ECMD_CANCEL */) {
        const { reset_cmd_vars } = await import('./cmd.js');
        reset_cmd_vars(true);
        return 0x02;
    }
    return res === 0x01 ? 1 : 0;
}

// C ref: wizcmds.c:671 wiz_show_wmodes() — #wmode.
async function wmode_extcmd() {
    const { wiz_show_wmodes } = await import('./wizcmds.js');
    return await wiz_show_wmodes();
}

// C ref: do.c doddrop() — fully implemented in invent.js and wired to the raw
// 'D' key (js/cmd.js), but absent from HANDLERS so "#droptype<Enter>" silently
// no-oped and its menu-answer keystrokes leaked into rhack().
// In menustyle:traditional doddrop() returns ggetobj()'s item COUNT, and
// rhack() reads that as ECMD_* bits (1 TIME, 2 CANCEL, 4 FAIL): dropping six
// items is 0b110 (CANCEL|FAIL, no game time), two items is CANCEL, three is
// TIME|CANCEL.  doextcmd()'s `res === 1` wants plain ECMD_TIME, so translate.
async function doddrop_extcmd() {
    const rD = await doddrop();
    // C ref: cmd.c rhack():3810-3813 reset_cmd_vars(TRUE) zeroes gm.multi.
    if ((rD & 6) !== 0) game.multi = 0;
    return (rD & ECMD_TIME) !== 0 ? 1 : 0;
}

// C ref: cmd.c rhack():3775-3801 — a MOVEMENTCMD (do_move_west() etc., js/cmd.js
// :5640-5670) calls set_move_cmd() to STAGE u.dx/u.dy/domove_attempting, and
// rhack() itself then calls domove() (WALK) or drives the run/rush engine
// (RUSH).  js/cmd.js's set_move_cmd()/do_move_*()/do_rush_*()/do_run_*() are a
// faithful but ORPHANED port: nothing in this file (the only dispatcher for
// '#movewest' etc.) ever consumed domove_attempting, so the command silently
// no-oped and its keystrokes ran as fresh top-level commands.  Reimplemented
// directly against dx/dy here (skipping the staging indirection) rather than
// calling do_move_west(), since domove() (dynamic import, same TDZ hazard as
// wizmondiff_extcmd) takes dx/dy directly — mirrors the raw isMovementKey
// branch (js/cmd.js ~1688) exactly, nopick/menu_requested reset included.
async function domove_extcmd(dx, dy) {
    const { domove } = await import('./cmd.js');
    game.context.nopick = game.iflags?.menu_requested ? 1 : 0;
    if (game.iflags) game.iflags.menu_requested = false;
    await domove(dx, dy);
    return game.context.move === 1 ? 1 : 0;
}

// C ref: cmd.c rhack():3792-3799 — the RUSH/RUN half of the same dead-end;
// mirrors the raw isRunKey/CTRL_RUSH_DIR branches (js/cmd.js ~1620/1636),
// which already drive the whole multi-turn run/rush inline via hack.js's
// do_run()/do_run_prefixed() and leave context.move=0 (every elapsed turn was
// already taken via the moveloop calls inside run_movement()).
async function runrush_extcmd(dx, dy, rush) {
    game.context.nopick = game.iflags?.menu_requested ? 1 : 0;
    if (game.iflags) game.iflags.menu_requested = false;
    if (rush) await do_run_prefixed(dx, dy, 3);
    else await do_run(dx, dy);
    return 0;
}

// C ref: wizcmds.c:1790 wiz_mon_diff() — was fully implemented in wizcmds.js
// but never wired into HANDLERS, so #wizmondiff silently no-opped (fn
// undefined): no window opened, and the keystrokes C's real window would have
// absorbed instead leaked into the live game, permanently desyncing the
// session.  Dynamic import, not static: a static `import { wiz_mon_diff }
// from './wizcmds.js'` here flips this file's ESM evaluation order relative
// to the options.js/cfgfiles.js cycle and throws "Cannot access
// 'CONFIG_LINE_STMT' before initialization" at load — see
// [[mktrap-victim-tdz-is-real]], same hazard class, a different edge.
async function wizmondiff_extcmd() {
    const { wiz_mon_diff } = await import('./wizcmds.js');
    return await wiz_mon_diff();
}

// C ref: cmd.c:4332 doherecmdmenu() -> here_cmd_menu() -> there_cmd_menu(u.ux,
// u.uy, CLICK_1).  Only the u_at(x,y) arm (there_cmd_menu_self) is reachable
// from '#herecmdmenu'; MCMD_* dispatch goes through act_on_act()'s cmdq, and
// only the no-op ESC path is exercised, so a selection is accepted then
// dropped.  With no HANDLERS entry the menu never drew AND the dismissing key
// fell through to rhack() as a fresh command.
async function doherecmdmenu() {
    const u = game.u;
    const x = u.ux, y = u.uy;
    const typ = game.level?.at?.(x, y)?.typ | 0;
    const items = [];
    // `cmd` is the HANDLERS key of the command act_on_act() queues for the item
    // and `keys` the CQ_CANNED keys it queues after it (cmd.c:4658-4880).
    const push = (ch, desc, cmd, keys = '') => items.push({ ch, desc, cmd, keys });
    // Accelerators are assigned by the tty menu in add order: a, b, c, ...
    const nextCh = () => String.fromCharCode(97 + items.length);

    // C ref: cmd.c:4446-4451 — drinking and dipping need can_reach_floor(FALSE).
    if ((IS_FOUNTAIN(typ) || IS_SINK(typ)) && can_reach_floor(false))
        push(nextCh(), `Drink from the ${IS_FOUNTAIN(typ) ? 'fountain' : 'sink'}`, 'quaff', 'y');
    if (IS_FOUNTAIN(typ) && can_reach_floor(false)) push(nextCh(), 'Dip something into the fountain', 'dip');
    if (IS_THRONE(typ)) push(nextCh(), 'Sit on the throne', 'sit');
    if (IS_ALTAR(typ)) push(nextCh(), 'Sacrifice something on the altar', 'offer');

    const stway = stairway_at(x, y);
    if (stway && stway.up)
        push(nextCh(), `Go up the ${stway.isladder ? 'ladder' : 'stairs'}`, 'up');
    if (stway && !stway.up)
        push(nextCh(), `Go down the ${stway.isladder ? 'ladder' : 'stairs'}`, 'down');
    // C ref: cmd.c:4468 there_cmd_menu_self() — "another movement choice".
    if (u.usteed)
        push(nextCh(), `Dismount ${x_monnam(u.usteed, /*ARTICLE_THE*/ 1, null,
                                            /*SUPPRESS_SADDLE*/ 0x08, false)}`, 'ride');

    // C ref: cmd.c:4482 OBJ_AT(x,y) — svl.level.objects[x][y] is the raw top of
    // the pile (not vobj_at), and `otmp->nexthere` means "more than one here".
    const { objects_at } = await import('./invent.js');
    const pile = objects_at(x, y) || [];
    const otmp = pile[0];
    if (otmp) {
        push(nextCh(), `Pick up ${pile.length > 1 ? 'items' : obj_doname(otmp)}`, 'pickup');
        if (is_container_otyp(otmp.otyp)) {
            push(nextCh(), `Loot ${obj_doname(otmp)}`, 'loot');
            push(nextCh(), `Tip ${obj_doname(otmp)}`, 'tip', 'y');
        }
        if (otmp.oclass === FOOD_CLASS_X)
            push(nextCh(), `Eat ${obj_doname(otmp)}`, 'eat', 'y');
    }
    if (inventoryArray().length) {
        push(nextCh(), 'Inventory', 'inventory');
        push(nextCh(), 'Drop items', 'droptype');
    }
    push(nextCh(), 'Rest one turn', 'wait');
    push(nextCh(), 'Search around you', 'search');
    push(nextCh(), 'Look at what is here', 'look');
    push(nextCh(), 'Pray here', 'pray');
    push(nextCh(), 'Engrave here', 'engrave');
    push(nextCh(), 'View attributes', 'attributes');
    push(nextCh(), 'Access memories', 'prevmsg');
    const { num_spells } = await import('./spell.js');
    if (num_spells() > 0) push(nextCh(), 'Cast a spell', 'cast');
    const ttmp = herecmd_t_at(x, y);
    if (ttmp && ttmp.tseen && ttmp.ttyp !== VIBRATING_SQUARE)
        push(nextCh(), 'Attempt to disarm trap', 'untrap');
    // C ref: cmd.c:4650 compares glyph_at(x,y) with hero_glyph, not whether
    // the hero can be seen. A displayed cloud can cover a visible hero.
    if (u?.Upolyd || u?.usteed || !pg_glyph_at(x, y).isyou)
        push(nextCh(), 'Look at map symbol', 'lookatmap');

    // C ref: cmd.c:4880 — K==0 falls through to a move/travel, never a menu.
    if (!items.length) return 0;
    /* cmd.c there_cmd_menu_common(): a PICK_ONE select_menu(); tty's menu
       loop owns paging, counts and MENU_SEARCH. */
    const entries = [{ text: 'What do you want to do?', ...menuHeadStyle() }, { text: '' },
        ...items.map((it) => ({ text: it.desc, item: { value: it, sel: it.ch, selected: false, count: -1 } }))];
    const committed = await select_command_menu(entries, { how: 1 /* PICK_ONE */ });
    await dismiss_invent_screen();
    const picked = committed ? entries.find((e) => e.item?.selected)?.item.value ?? null : null;
    /* C ref: cmd.c:4658 act_on_act() queues the chosen command (plus canned
       answers) and rhack() runs it next; a dismissed menu costs no time. */
    if (!picked) return 0;
    // C ref: cmd.c act_on_act() MCMD_DRINK/MCMD_EAT/MCMD_TIP: `cmdq_add_ec(
    // CQ_CANNED, <cmd>); cmdq_add_key(CQ_CANNED, 'y')` — the command's floor
    // prompt takes the canned key through yn_function(addcmdq=TRUE) without
    // drawing itself.  A command that bails before prompting leaves the key
    // queued for the next rhack(), never in a keyboard buffer that outlives the
    // process.
    if (picked.cmd === 'untrap') {
        /* C ref: cmd.c act_on_act() MCMD_UNTRAP_HERE: `cmdq_add_ec(CQ_CANNED,
           dountrap); cmdq_add_dir(CQ_CANNED, 0, 0, 1)`.  A dountrap that bails in
           could_untrap() before its getdir() leaves the dir queued, which the next
           rhack() pops and clears; it is not a '>' keystroke for the next prompt. */
        const { cmdq_add_dir } = await import('./cmd.js');
        const { CQ_CANNED } = await import('./const.js');
        cmdq_add_dir(CQ_CANNED, 0, 0, 1);
    } else if (picked.keys) {
        const { cmdq_add_key } = await import('./invent.js');
        const { CQ_CANNED } = await import('./const.js');
        for (const k of picked.keys) cmdq_add_key(CQ_CANNED, k);
    }
    const fn = HANDLERS[picked.cmd];
    if (!fn) return 0;
    /* doherecmdmenu() returns ECMD_OK with the command on CQ_CANNED, so it runs
       in a NEW moveloop_core() iteration whose once-per-input hallucination /
       warning redraw (display-RNG draws) comes first. */
    const { moveloop_input_redraw } = await import('./allmain.js');
    await moveloop_input_redraw();
    /* C ref: cmd.c rhack() — the command act_on_act() queued on CQ_CANNED runs
       as its own rhack(), which clears CQ_REPEAT and records ITSELF; so ^A
       repeats the chosen command, not #herecmdmenu. */
    game._ext_tlist = picked.cmd;
    return await fn();
}

// C ref: cmd.c:4819 act_on_act() MCMD_LOOK_AT: `gc.clicklook_cc.x = u.ux + dx;
// ... cmdq_add_ec(CQ_CANNED, doclicklook)` -- dx,dy are 0 for the hero's own
// square.  doclicklook() -> auto_describe() puts the description on the top line.
async function lookatmap_herecmd() {
    const { doclicklook } = await import('./cmd.js');
    game.clicklook_cc = { x: game.u.ux, y: game.u.uy };
    return await doclicklook();
}

// C ref: trap.c t_at(x, y).
function herecmd_t_at(x, y) {
    for (const t of game.level?.traps ?? [])
        if (t.tx === x && t.ty === y) return t;
    return null;
}
const FOOD_CLASS_X = 7;   // js/mkobj.js object classes

// C ref: wizcmds.c:176 wiz_map() — mark every trap seen, reveal every
// engraving, then do_mapping(), whose tail (exercise(A_WIS, TRUE)) draws one
// rn2(19).  With no HANDLERS entry this fell through to the no-op, so the map
// stayed dark.  do_mapping() takes C's hero_memory branch here, so there's no
// browse_map() getpos loop and no extra keystroke consumed.
export async function wiz_map_extcmd() {
    const { do_mapping } = await import('./detect.js');
    // C ref: wizcmds.c:183 notice_mon_off() .. :193 notice_mon_on() -- blocks the
    // mention_map/spot_monsters announcements for the whole mapping pass.
    const { notice_mon_off, notice_mon_on } = await import('./hack.js');
    notice_mon_off();
    // C ref: wizcmds.c:181-195 — `save_Hconf = HConfusion, save_Hhallu =
    // HHallucination; HConfusion = HHallucination = 0L; ...; do_mapping();
    // ...restore`.  The mapping pass therefore redraws every square with
    // plain glyphs (no hallucinatory display-RNG draws, no confusion skips).
    // This port keeps those timers in several u / u.uprops fields.
    const u = game.u;
    const slots = [[u, 'uhallu'], [u, 'HHallucination'], [u, 'Hallucination'],
                   [u, 'uconf'], [u, 'HConfusion'],
                   [u?.uprops, 'Hallucination'], [u?.uprops, 'HHallucination'],
                   [u?.uprops, 'Confusion']].filter(([o, k]) => o && o[k]);
    const saved = slots.map(([o, k]) => o[k]);
    // C ref: wizcmds.c:184. Temporarily clearing these properties does not
    // dirty botl, so a mapping browse keeps the previously published status.
    const { status_hold, Hallucination_u } = await import('./display.js');
    status_hold('hallucination', Hallucination_u());
    status_hold('confusion', (u.uprops?.Confusion || 0) > 0);
    for (const [o, k] of slots) o[k] = typeof o[k] === 'boolean' ? false : 0;
    try {
        // C ref: wizcmds.c:185-188 `t->tseen = 1; map_trap(t, TRUE);` — the trap
        // glyph is drawn over whatever stands there, the hero included (nothing
        // re-runs newsym() on his square afterwards).
        const { map_trap: map_trap_cell } = await import('./detect.js');
        for (const t of (game.level?.traps || [])) { t.tseen = 1; map_trap_cell(t, true); }
        // C ref: wizcmds.c:189-191 `map_engraving(ep, TRUE)` — maps and shows the
        // engraving glyph; it never sets ep->erevealed (only seeing or feeling
        // the square does), so a later out-of-sight redraw still shows floor.
        const { engraving_glyph, show_glyph_cell, bg_attr, remember_glyph, engraving_to_glyph } = await import('./display.js');
        for (const ep of (game.level?.engravings || [])) {
            const lev = game.level.at(ep.engr_x, ep.engr_y);
            if (!lev) continue;
            const g = engraving_glyph(lev);
            if (game.level.flags?.hero_memory) {
                lev.invisMon = false; /* levl[x][y].glyph replaced: a remembered 'I' is gone */
                remember_glyph(lev, { ch: g.ch, color: g.color, decgfx: g.dec, bwEngr: g.bwEngr },
                    engraving_to_glyph(ep));
            }
            show_glyph_cell(ep.engr_x, ep.engr_y, g.ch, g.color, g.dec, bg_attr(g));
        }
        await do_mapping();
    } finally {
        notice_mon_on();
        slots.forEach(([o, k], i) => { o[k] = saved[i]; });
    }
    return 0;   /* ECMD_OK — no time passes */
}

// C ref: cmd.c { '\177', "terrain", ..., doterrain } — '#terrain' is the same
// command as the <rubout> key.  It had no HANDLERS entry, so the extended form
// silently did nothing and its menu's keystrokes went to the command parser.
async function doterrain_extcmd() {
    const { doterrain } = await import('./hack.js');
    return await doterrain();
}

// C ref: cmd.c { '.', "wait", donull } — '#wait' is the same command as '.'.
// It had no handler, so the extended form silently cost no turn.
async function dowait_extcmd() {
    const { donull } = await import('./cmd.js');
    return await donull();
}

// C ref: cmd.c domonability() return convention — ECMD_OK(0)/ECMD_TIME(1);
// the extcmd dispatcher's turn convention already treats non-1 as "no turn",
// so this is a direct pass-through (kept as its own wrapper only so the
// HANDLERS table above reads the same way as its neighbors).
async function domonability_extcmd() {
    return await domonability();
}

// C ref: wizcmds.c wiz_identify() returns ECMD_OK (no turn elapses).
async function wiz_identify_extcmd() {
    await wiz_identify();
    return 0;
}

// C ref: timeout.c propertynames[] — the ordered property list #wizintrinsic
// (and #timeout) walks, "ordered by interest".  Entries are [prop-id, display
// name, u.uprops timeout field]; prop-id is the include/prop.h name.  Only two
// are load-bearing here: HALLUC_RES is skipped, and FIRE_RES gets a "--"
// separator ahead of it marking properties only ever timed in wizard mode.
// The timeout field names the u.uprops key this port already reads, so e.g. a
// timed FAST really does make Very_fast true in u_calc_moveamt.
const WIZINTRINSIC_PROPS = [
    ['INVULNERABLE', 'invulnerable', 'Invulnerable'],
    ['STONED', 'petrifying', 'Stoned'],
    ['SLIMED', 'becoming slime', 'Slimed'],
    ['STRANGLED', 'strangling', 'Strangled'],
    ['SICK', 'fatally sick', 'Sick'],
    ['STUNNED', 'stunned', 'Stun'],
    ['CONFUSION', 'confused', 'Confusion'],
    ['HALLUC', 'hallucinating', 'HHallucination'],
    ['BLINDED', 'blinded', 'Blinded'],
    ['DEAF', 'deafness', 'HDeaf'],
    ['VOMITING', 'vomiting', 'Vomiting'],
    ['GLIB', 'slippery fingers', 'Glib'],
    ['WOUNDED_LEGS', 'wounded legs', 'Wounded_legs'],
    ['SLEEPY', 'sleepy', 'Sleepy'],
    ['TELEPORT', 'teleporting', 'HTeleportation'],
    ['POLYMORPH', 'polymorphing', 'HPolymorph'],
    ['LEVITATION', 'levitating', 'Levitation'],
    ['FAST', 'very fast', 'HFast'],
    ['CLAIRVOYANT', 'clairvoyant', 'HClairvoyant'],
    ['DETECT_MONSTERS', 'monster detection', 'HDetect_monsters'],
    ['SEE_INVIS', 'see invisible', 'HSee_invisible'],
    ['INVIS', 'invisible', 'HInvis'],
    ['ACID_RES', 'acid resistance', 'HAcid_resistance'],
    ['STONE_RES', 'stoning resistance', 'HStone_resistance'],
    ['DISPLACED', 'displaced', 'HDisplaced'],
    ['PASSES_WALLS', 'pass thru walls', 'HPasses_walls'],
    ['MAGICAL_BREATHING', 'magical breathing', 'HMagical_breathing'],
    ['WWALKING', 'water walking', 'HWwalking'],
    ['FIRE_RES', 'fire resistance', 'HFire_resistance'],
    ['COLD_RES', 'cold resistance', 'HCold_resistance'],
    ['SLEEP_RES', 'sleep resistance', 'HSleep_resistance'],
    ['DISINT_RES', 'disintegration resistance', 'HDisint_resistance'],
    ['SHOCK_RES', 'shock resistance', 'HShock_resistance'],
    ['POISON_RES', 'poison resistance', 'HPoison_resistance'],
    ['DRAIN_RES', 'drain resistance', 'HDrain_resistance'],
    ['SICK_RES', 'sickness resistance', 'HSick_resistance'],
    ['ANTIMAGIC', 'magic resistance', 'HAntimagic'],
    ['HALLUC_RES', 'hallucination resistance', 'HHalluc_resistance'],
    ['BLND_RES', 'light-induced blindness resistance', 'HBlnd_resistance'],
    ['FUMBLING', 'fumbling', 'HFumbling'],
    ['HUNGER', 'voracious hunger', 'HHunger'],
    ['TELEPAT', 'telepathic', 'HTelepat'],
    ['WARNING', 'warning', 'HWarning'],
    ['WARN_OF_MON', 'warn: monster type or class', 'HWarn_of_mon'],
    ['WARN_UNDEAD', 'warn: undead', 'HWarn_undead'],
    ['SEARCHING', 'searching', 'HSearching'],
    ['INFRAVISION', 'infravision', 'HInfravision'],
    ['ADORNED', 'adorned (+/- Cha)', 'HAdorned'],
    ['STEALTH', 'stealthy', 'HStealth'],
    ['AGGRAVATE_MONSTER', 'monster aggravation', 'HAggravate_monster'],
    ['CONFLICT', 'conflict', 'HConflict'],
    ['JUMPING', 'jumping', 'HJumping'],
    ['TELEPORT_CONTROL', 'teleport control', 'HTeleport_control'],
    ['FLYING', 'flying', 'Flying'],
    ['SWIMMING', 'swimming', 'HSwimming'],
    ['SLOW_DIGESTION', 'slow digestion', 'HSlow_digestion'],
    ['HALF_SPDAM', 'half spell damage', 'HHalf_spell_damage'],
    ['HALF_PHDAM', 'half physical damage', 'HHalf_physical_damage'],
    ['REGENERATION', 'HP regeneration', 'HRegeneration'],
    ['ENERGY_REGENERATION', 'energy regeneration', 'Energy_regeneration'],
    ['PROTECTION', 'extra protection', 'HProtection'],
    ['PROT_FROM_SHAPE_CHANGERS', 'protection from shape changers', 'HProtection_from_shape_changers'],
    ['POLYMORPH_CONTROL', 'polymorph control', 'HPolymorph_control'],
    ['UNCHANGING', 'unchanging', 'HUnchanging'],
    ['REFLECTING', 'reflecting', 'HReflecting'],
    ['FREE_ACTION', 'free action', 'HFree_action'],
    ['FIXED_ABIL', 'fixed abilities', 'HFixed_abil'],
    ['LIFESAVED', 'life will be saved', 'HLifesaved'],
];

const DEFAULT_TIMEOUT_INCR = 30;   // C ref: wizcmds.c:945

// Build the #wizintrinsic menu entries.  Non-selectable entries (the end_menu()
// prompt, its blank line, the "--" separator) carry no `item`.
// C ref: wizcmds.c wiz_intrinsic() + win/tty/wintty.c tty_end_menu() (the
// prompt and a blank line are prepended, in that order, to the item list).
function wizIntrinsicEntries() {
    const uprops = game.u?.uprops || {};
    const propTimeout = (propId, key) => {
        const t = timed_prop(propId);
        return t ? (t.get(game.u || {}) || 0) : (uprops[key] || 0);
    };
    const entries = [
        { text: 'Which intrinsics?', ...menuHeadStyle() },
        { text: '', attr: 0 },
    ];
    // C ref: wizcmds.c:967 — command assistance, independent of verbose.
    if (game.iflags?.cmdassist !== false)
        entries.push({ text: `[Precede any selection with a count to increment by other than ${DEFAULT_TIMEOUT_INCR}.]`, attr: 0 });
    for (const [propId, name, key] of WIZINTRINSIC_PROPS) {
        // Grayswandir vs hallucination: never offered.
        if (propId === 'HALLUC_RES') continue;
        if (propId === 'FIRE_RES') entries.push({ text: '--', attr: 0 });
        const oldtimeout = propTimeout(propId, key);
        // C: Sprintf(buf, "%-27s [%li]", propname, oldtimeout)
        const label = oldtimeout ? `${name.padEnd(27)} [${oldtimeout}]` : name;
        entries.push({ text: label, attr: 0, item: { propId, name, key, oldtimeout, selected: false } });
    }
    return entries;
}

// C ref: wizcmds.c wiz_intrinsic() tail `docrt();` -- run for every outcome of
// the menu, including a cancelled one.
async function wiz_intrinsic_docrt() {
    // C ref: display.c docrt():1727 — `if (u.uswallow) { swallowed(1); goto
    // post_map; }`, skipping cls()/the message flush entirely.  This is a
    // SECOND full stomach repaint after make_hallucinated()'s own, and while
    // hallucinating each repaint spends eight more display-RNG picks, so
    // skipping it leaves every later frame one batch behind (seed0383 step 165).
    if (game.u?.uswallow) {
        // swallowed(1)'s own cls() pages the pending topline (unless an ESC'd
        // --More-- left WIN_STOP set, display_nhwindow's WIN_CANCELLED) and blanks it.
        const { swallowed } = await import('./display.js');
        await swallowed(1);
    } else {
        // C ref: display.c docrt_flags() non-swallow path — cls() (flush the
        // pending topline through its OWN --More--), vision_recalc(2), repaint
        // remembered glyphs, then vision_recalc(0)+see_monsters() to re-see
        // everything visible.  This whole pass was OUTRIGHT MISSING (only
        // flush_screen(1) ran after), so a hallucinating hero's map kept
        // showing make_hallucinated()'s own see_monsters()/see_objects() draw
        // instead of docrt()'s full second pass — every later screen one whole
        // redraw's worth of display-rng picks behind (heldout-mirror44
        // seed0383-wizard-hallucinate, step 165: C 40 more draws here, ours 0).
        // js/display.js's docrt() already ports this sequence faithfully
        // (message flush included); call it directly rather than also
        // flushing the message here — a duplicate EARLY flush closed this
        // step's capture before docrt()'s own redraw ran, pushing all 40
        // draws into the WRONG step.
        const { docrt } = await import('./display.js');
        await docrt();
    }
    await flush_screen(1);
}

// C ref: wizcmds.c wiz_intrinsic() — a PICK_ANY menu of every timeable
// property; each pick adds DEFAULT_TIMEOUT_INCR to its intrinsic timeout and
// plines "Timeout for <prop> set to/increased by N.".
async function wiz_intrinsic() {
    const entries = wizIntrinsicEntries();
    const committed = await select_command_menu(entries);
    await dismiss_invent_screen();
    if (!committed) {
        // ESC deselects everything and cancels; wiz_intrinsic() still ends
        // with docrt() (no pick, n <= 0).
        await wiz_intrinsic_docrt();
        return 0;
    }
    const u = game.u;
    if (!u.uprops) u.uprops = {};
    game._toplin = 0;
    for (const e of entries) {
        const it = e.item;
        if (!it || !it.selected) continue;
        const slot = timed_prop(it.propId);
        const oldtimeout = slot ? (slot.get(u) || 0) : (u.uprops[it.key] || 0);
        const amount = it.count == null || it.count === -1 ? DEFAULT_TIMEOUT_INCR : it.count | 0;
        if (amount <= 0) continue;
        let newtimeout = Math.min(oldtimeout + amount, TIMEOUT);
        // C: SICK/SLIMED/STONED never have their existing timeout extended.
        if ((it.propId === 'SICK' || it.propId === 'SLIMED' || it.propId === 'STONED')
            && oldtimeout > 0 && newtimeout > oldtimeout)
            newtimeout = oldtimeout;
        // C ref: wizcmds.c:1032 — HALLUC does NOT take the default
        // "Timeout for ..." arm; it goes through make_hallucinated(), whose own
        // feedback is "Oh wow!  Everything looks so cosmic!" and which refreshes
        // the (now hallucinatory) map first.
        if (it.propId === 'HALLUC') {
            const { make_hallucinated } = await import('./potion.js');
            await make_hallucinated(newtimeout, true, 0);
            continue;
        }
        // C ref: wizcmds.c:1020 `case BLINDED: make_blinded(newtimeout, TRUE)`
        if (it.propId === 'BLINDED') {
            const { make_blinded_hero } = await import('./potion.js');
            await make_blinded_hero(newtimeout, true);
            continue;
        }
        const potion = await import('./potion.js');
        switch (it.propId) {
        case 'DEAF':
            await potion.make_deaf(newtimeout, true);
            continue;
        case 'SICK':
            await potion.make_sick(newtimeout, '#wizintrinsic', true, rn2(2) ? 2 : 1);
            continue;
        case 'SLIMED':
            await potion.make_slimed(newtimeout, `You are${oldtimeout ? ' still' : ''} turning into slime.`);
            continue;
        case 'STONED': {
            const { KILLED_BY } = await import('./const.js');
            await potion.make_stoned(newtimeout, `You are${oldtimeout ? ' still' : ''} turning into stone.`,
                                     KILLED_BY, '#wizintrinsic');
            continue;
        }
        case 'STUNNED':
            await (await import('./mhitu.js')).make_stunned_u(newtimeout, true);
            continue;
        case 'VOMITING':
            await potion.make_vomiting(newtimeout, false);
            await update_topl(`You are${oldtimeout ? ' still' : ''} vomiting.`);
            continue;
        case 'GLIB':
            await potion.make_glib(newtimeout);
            break;
        case 'WARN_OF_MON': {
            // C ref: wizcmds.c wiz_intrinsic() case WARN_OF_MON — with no
            // Warn_of_mon yet, the timed warning is for grid bugs.
            const wp = u.uprops || {};
            if (!((wp.HWarn_of_mon | 0) || (wp.EWarn_of_mon | 0)
                  || ((u.uprops_extrinsic || {})[32 /* WARN_OF_MON */] | 0))) {
                const { monster_by_pmidx } = await import('./makemon.js');
                const wt = ((game.context ||= {}).warntype ||= {});
                wt.speciesidx = 116 /* PM_GRID_BUG */;
                wt.species = monster_by_pmidx(wt.speciesidx);
            }
            if (slot) slot.set(u, newtimeout); else u.uprops[it.key] = newtimeout;
            break;
        }
        default:
            if (slot) slot.set(u, newtimeout); else u.uprops[it.key] = newtimeout;
            break;
        }
        game.botl = true;
        // update_topl, not pline: the two "Timeout for ..." lines share one
        // topline (C update_topl appends with two spaces while it fits).
        await update_topl(`Timeout for ${it.name} ${oldtimeout ? 'increased by' : 'set to'} ${amount}.`);
        // C ref: wizcmds.c:1081-1088 — after the timeout change.
        if (it.propId === 'LEVITATION' || it.propId === 'FLYING')
            (await import('./polyself.js')).float_vs_flight();
        else if (it.propId === 'PROT_FROM_SHAPE_CHANGERS')
            await (await import('./mon.js')).rescham();
        if ((it.propId === 'WWALKING' || it.propId === 'LEVITATION' || it.propId === 'FLYING')
            && u.uinwater) {
            await (await import('./trap.js')).pooleffects(false);
        }
    }
    await wiz_intrinsic_docrt();
    return 0;
}

// C ref: end.c done2() — '#quit'.  Implemented in end.js (it shares state/
// helpers with done()/disclose()); dynamic import matches this file's
// existing pattern for the other end.js-adjacent commands.
async function doquit_extcmd() {
    const { doquit } = await import('./end.js');
    return await doquit();
}

async function doorganize_extcmd() {
    await doorganize();
    return 0;
}

// C ref: cmd.c doextcmd().  '#' entry: read an extended command name and
// dispatch it.  The `do { ... } while (func == doextlist)` wrapper matters:
// after "#?" runs the extended-commands-list menu (doextlist), C re-prompts
// "#" for another extended command name instead of returning — without it,
// the keystrokes the recording sends to that second "#" prompt (and any
// prompt after it, for as long as the answer keeps being "?") leak into
// rhack() as fresh top-level commands and desync the rest of the session.
// C ref: cmd.c rhack():3810-3816 — a command that returns ECMD_OK without
// ECMD_TIME (or ECMD_CANCEL/ECMD_FAIL) runs reset_cmd_vars(), whose
// `gm.multi = 0` also clears the multi = -1 that savelife() set when the
// command's own damage killed the hero and a wizard-mode "Die?" was declined
// (a failed #ride's slip damage), so no turn passes before the next command.
function reset_multi_no_time() {
    if ((game.multi | 0) < 0) game.multi = 0;
}

// C ref: cmd.c rhack():3762-3773 — a PREFIXCMD run through doextcmd() marks
// prefix_seen and loops back to read ANOTHER command (got_prefix_input),
// which a non-movement key then refuses with "The 'F' prefix should be
// followed by a movement command." (3717-3722).  The F/g/G keys do this
// inline in cmd.js rhack(); the #fight/#run/#rush/#reqmenu spellings only
// armed the flag and let the next key run as an ordinary command.  A #repeat
// replay of such an entry (CQ_REPEAT holds the prefix's ec, then the command
// key) loops the same way, popping the next queued entry.
async function prefix_got_input(txt, res) {
    const armed = (txt === 'fight' && game.context.forcefight)
        || ((txt === 'run' || txt === 'rush') && game.context.run_prefix)
        || (txt === 'reqmenu' && game.iflags?.menu_requested);
    if (!armed || res === 1) return false;
    const { rhack } = await import('./cmd.js');
    game.context.move = 0;
    game.multi = 0;
    const savedSeen = game.context._prefix_seen;
    game.context._prefix_seen = true;
    const savedVia = game.context._m_via_ext;
    game.context._m_via_ext = txt === 'reqmenu';
    await rhack(0);
    game.context._m_via_ext = savedVia;
    game.context._prefix_seen = savedSeen;
    return true;
}

// C ref: cmd.c rhack() do_cmdq_extcmd -- a CMDQ_EXTCMD entry (queued by an
// earlier doextcmd() for #repeat) runs its command directly, no '#' prompt.
export async function run_extcmd_txt(txt) {
    const fn = HANDLERS[txt];
    // C ref: cmd.c rhack():3728-3729. A queued extended command is dispatched
    // directly, so its f_text arms the timed occupation BEFORE the first call.
    if ((game.multi ?? 0) > 0) {
        if (txt === 'search') game._search_occupation = true;
        else if (txt === 'wait') game._wait_occupation = true;
    }
    let res = 0;
    if (fn) res = await fn();
    if (await prefix_got_input(txt, res)) return res;
    game.context.move = res === 1 ? 1 : 0;
    if (res !== 1) reset_multi_no_time();
    return res;
}

export async function doextcmd() {
    let fn, res = 0, lastTxt = '';
    for (;;) {
        const idx = await tty_get_ext_cmd();
        if (idx < 0) {
            game.context.move = 0;
            return 0;
        }
        const [txt, flags] = EXTCMDLIST[idx];
        if (game.extensions?.listeners.has('cmd_before')) {
            const answer = await (await import('./extensions.js')).extensionEvent('cmd_before', txt);
            if (answer === false || answer === 'handled') {
                game.context.move = answer === 'handled' ? 1 : 0;
                if (answer === 'handled') game._ext_tlist = txt;
                return game.context.move;
            }
        }
        // C ref: cmd.c:463 can_do_extcmd() — a WIZMODECMD command must be
        // refused outside wizard mode even when typed by its FULL NAME (not
        // just via an unbound raw key); this check was entirely missing, so
        // e.g. "#wizidentify<Enter>" ran the real debug-identify menu in a
        // normal game.  cmd.js has its own can_do_extcmd(), but it's dead
        // code (never called) and operates on a different extcmdlist shape,
        // so this re-implements just the WIZMODECMD half against THIS file's
        // EXTCMDLIST, matching the message wizcmds.js's unavail() already
        // uses.
        if ((flags & WIZMODECMD) && !game.flags?.debug) {
            game.context.move = 0;
            await pline(`Unavailable command '${txt}'.`);
            return 0;
        }
        // C ref: cmd.c:507-511. An unsupported m-prefix on a #command
        // warns and is cleared, but the extended command still executes.
        if (game.iflags?.menu_requested) {
            const { extcmdlist, accept_menu_prefix, cmd_from_func, cmd_visctrl } = await import('./cmd.js');
            const command = extcmdlist.find(ec => ec.ef_txt === txt);
            if (!accept_menu_prefix(command)) {
                const prefix = cmd_visctrl(cmd_from_func('do_reqmenu'));
                await pline(`'${prefix}' prefix has no effect for the ${txt} command.`);
                game.iflags.menu_requested = false;
            }
        }
        fn = HANDLERS[txt];
        lastTxt = txt;
        res = 0;
        // C ref: cmd.c doextcmd() `ge.ext_tlist = &extcmdlist[idx]` -- tell
        // rhack() what command is actually executing so it can queue it for ^A.
        game._ext_tlist = txt;
        if (fn) {
            res = await fn();
        }
        if (fn !== doextlist) break;
    }
    if (await prefix_got_input(lastTxt, res)) return res;
    // C ref: doextcmd returns the command's ECMD_* result; ECMD_TIME (1)
    // makes the move loop advance a turn.  Commands we don't model return 0.
    game.context.move = res === 1 ? 1 : 0;
    if (res !== 1) reset_multi_no_time();
    return res;
}

// ── #invoke / #tip / #untrap ────────────────────────────────────────────────
// All three were absent from HANDLERS while their names WERE in EXTCMDLIST, so
// the command echoed and then silently did nothing.  The real cost is not the
// missing message: the answer keystroke falls through to rhack() as a fresh
// command, which desynchronises every later step in the session.

// C ref: pickup.c:3505 choose_tip_container_menu() — PICK_ONE over the floor
// containers here, plus a preselected "tip something being carried" entry.
// Returns 1 (ECMD_TIME) after tipping a floor container, 0 (ECMD_OK) to fall
// through to the inventory getobj(), or -1 (ECMD_CANCEL) on ESC.
async function choose_tip_container_menu() {
    const dummyobj = {};
    const entries = [];
    let menu_ch = 'a';
    for (const otmp of objects_at(game.u.ux, game.u.uy)) {
        if (!is_container_otyp(otmp.otyp)) continue;
        const sym = menu_glyph_sym(flash_obj_glyph(otmp));
        entries.push({ sel: menu_ch, text: obj_doname(otmp), value: otmp, sym });
        menu_ch = nextMenuCh(menu_ch);
    }
    if (inventoryArray().length) {
        entries.push({ sel: null, text: '' });
        /* use 'i' for inventory unless there are so many
           containers that it's already being used */
        const n_boxes = entries.length - 1;
        const ch = (n_boxes <= 'i'.charCodeAt(0) - 'a'.charCodeAt(0)
                    && !game.flags?.lootabc) ? 'i' : menu_ch;
        entries.push({ sel: ch, text: 'tip something being carried', value: dummyobj,
                       selected: true });
    }
    const picks = await run_pickone_corner_menu('Tip which container?', entries);
    const n = picks ? picks.length : -1;
    let otmp = (n <= 0) ? null : picks[0];
    if (n > 1 && otmp === dummyobj) otmp = picks[1];
    if (otmp && otmp !== dummyobj) {
        await tipcontainer_c(otmp);
        return 1;
    }
    return n === -1 ? -1 : 0;
}

// C ref: pickup.c:3906 tipcontainer_gettarget(): count eligible destinations
// first, and ask only when a carried container can receive the contents.
async function tipcontainer_gettarget(box, only_count_targets = false) {
    const dummyobj = {};
    const entries = [];
    let count = 0;
    for (let pass = 0; pass < 2; pass++) {
        if (pass === 1) {
            if (only_count_targets || !count)
                return { target: null, cancelled: false, count };
            entries.push({ sel: '-', text: `on the ${surface(game.u.ux, game.u.uy)}`,
                           value: dummyobj, selected: true },
                         { sel: null, text: '' });
        }
        let n_conts = 0, hands_available = true;
        for (const otmp of inventoryArray()) {
            if (otmp === box) continue;
            if (!is_container_otyp(otmp.otyp) || objects[otmp.otyp].holds === false
                || (otmp.otyp === BAG_OF_TRICKS_OTYP && otmp.dknown
                    && objects[otmp.otyp]?.oc_name_known))
                continue;
            if (!n_conts++) hands_available = await u_handsy();
            const exclude_it = !hands_available || (otmp.olocked && otmp.lknown);
            if (pass === 0) {
                if (!exclude_it) count++;
            } else {
                const text = `${exclude_it ? '    ' : ''}${obj_doname(otmp)}`;
                const sym = menu_glyph_sym(flash_obj_glyph(otmp));
                entries.push({ sel: exclude_it ? null : otmp.invlet, text,
                               value: otmp, sym });
            }
        }
    }
    const picks = await run_pickone_corner_menu(
        `Where to tip the contents of ${obj_doname(box)}`, entries);
    const n = picks ? picks.length : -1;
    let target = null;
    if (n > 0) {
        target = picks[0];
        /* PICK_ONE with a preselected item might return 2; if so, choose
           the one that wasn't preselected */
        if (n > 1 && target === dummyobj) target = picks[1];
        if (target === dummyobj) target = null;
    }
    return { target, cancelled: n === -1 };
}

// C ref: win/tty/wintty.c process_menu_window()/tty_select_menu() for a
// single-page PICK_ONE corner menu whose entries may be preselected.
// entries: { sel (null for a non-selectable line), text, value, selected }.
// The first paint marks a preselected entry '*'.  An explicit selector
// toggles that entry and finishes, return/space finish, ESC cancels,
// '-'/'\\' (when not selectors) clear every selection, other keys ring the
// bell.  Returns the selected values in menu order, or null when cancelled.
async function run_pickone_corner_menu(title, entries) {
    if (game._toplin === 1 || game._yn_need_more) await topl_more();
    game._yn_need_more = false;
    game._pending_message = '';
    game._toplin = 0;
    const sels = entries.filter((e) => e.sel).map((e) => e.sel).join('');
    // wintty.c toggle_menu_curr(): a counted pick of a selected entry only
    // changes its count; otherwise a selected entry deselects, an unselected
    // one selects (a bare 0 count does nothing).
    const toggle = (e, counting, count) => {
        if (e.selected) { if (!(counting && count > 0)) e.selected = false; }
        else if (!counting || count > 0) e.selected = true;
    };
    const picked = () => entries.filter((x) => x.sel && x.selected).map((x) => x.value);
    let result;
    let blankTop = false;      // getlin("Search for:") cleared the title row
    for (;;) {
        const lines = [{ text: blankTop ? '' : title, ...menuHeadStyle() }, { text: '' }];
        const showSyms = (game.iflags?.use_menu_glyphs ?? true)
            && (!((game.iflags?.menuobjsyms ?? 4) & 4)
                || entries.every(e => e.sel));
        for (const e of entries) {
            const sym = showSyms && e.sel && !e.selected ? e.sym : null;
            lines.push({ text: e.sel ? `${e.sel} ${e.selected ? '*' : sym?.ch ?? '-'} ${e.text}` : e.text,
                         symColor: sym?.color });
        }
        // C ref: tty_end_menu() sized cw->maxcol (and so offx) with the title;
        // a search's erased title row does not resize the window.
        let maxcol = Math.max('(end) '.length, title.length + 2);
        for (const ln of lines) maxcol = Math.max(maxcol, ln.text.length + 2);
        draw_corner_window(lines, maxcol, '(end)', 1);
        let redraw = false;
        let count = 0, counting = false;
        for (;;) {
            const key = xwaitforspace_note(await nhgetch());
            const ch = key === 27 ? '\x1b' : String.fromCharCode(key);
            if (sels.includes(ch)) {                     /* explicit choice */
                toggle(entries.find((x) => x.sel === ch), counting, count);
                result = picked();
                break;
            }
            if (ch >= '0' && ch <= '9') {
                count = count * 10 + key - 48;
                if (count !== 0) counting = true;
                continue;
            }
            if (ch === '\x1b') {
                if (counting) { count = 0; counting = false; continue; }
                result = null;
                break;
            }
            if (ch === '\n' || ch === '\r' || ch === ' ') { result = picked(); break; }
            if (ch === ':') {
                const reply = await hooked_tty_getlin('Search for:', null);
                blankTop = true;
                redraw = true;
                if (reply && reply[0] !== '\x1b') {
                    const hit = entries.find((x) => x.sel && pmatchi(`*${reply}*`, `${x.sel} - ${x.text}`));
                    if (hit) { toggle(hit, counting, count); result = picked(); redraw = false; }
                }
                break;
            }
            if ((ch === '-' || ch === '\\') && entries.some((x) => x.selected)) {
                for (const x of entries) x.selected = false;
                redraw = true;
                break;
            }
            /* PICK_ONE ignores select/invert; page keys are no-ops on one page; else tty_nhbell() */
        }
        if (!redraw) break;
    }
    delete game._modal_screen;
    return result;
}

// C ref: pickup.c:3688 tipcontainer(). The destination menu comes first,
// then js/pickup.js tipcontainer() runs the checks and the spill.
async function tipcontainer_c(box) {
    const { target, cancelled } = await tipcontainer_gettarget(box);
    if (cancelled) return;
    await tipcontainer(box, target);
}

// C ref: pickup.c:3562 dotip() — tip a floor container here (asking about each
// one, or via a menu when there are several), otherwise fall through to
// getobj("tip") for a carried container or some other tippable item.
export async function dotip() {
    const u = game.u;
    /* check floor container(s) first; at most one will be accessed */
    const boxes = container_at(u.ux, u.uy, true);
    if (boxes > 0
        && (!game.iflags?.menu_requested
            || (menu_style() === MENU_TRADITIONAL && boxes > 1))) {
        const buf = `You can't tip ${game.flags?.verbose === false ? 'a container'
            : boxes > 1 ? 'one' : 'it'} while carrying so much.`;
        /* hack.c check_capacity(str) */
        const overloaded = near_capacity() >= EXT_ENCUMBER;
        if (overloaded) await pline(buf);
        if (!overloaded && await able_to_loot(u.ux, u.uy, false)) {
            if (boxes > 1) {
                /* pick one container via menu or ... */
                const res = await choose_tip_container_menu();
                if (res !== 0) return res > 0 ? 1 : 0;
                /* else pick-from-invent below */
            } else {
                for (const cobj of objects_at(u.ux, u.uy)) {
                    if (!is_container_otyp(cobj.otyp)) continue;
                    const { count } = await tipcontainer_gettarget(cobj, true);
                    const prompt = count ? ' here, tip it?'
                        : ` here, tip it onto the ${surface(cobj.ox, cobj.oy)}?`;
                    const c = await yn_function(
                        safe_qbuf('There is ', prompt, cobj,
                                       obj_doname, ansimpleoname, 'container'),
                        'ynq', 'q', true);
                    if (c === 'q') return 0;                 // ECMD_OK
                    if (c === 'n') continue;
                    await tipcontainer_c(cobj);
                    /* can only tip one container at a time */
                    return 1;                                // ECMD_TIME
                }
            }
        }
    }

    /* either no floor container(s) or 'm' prefix was used to ignore such
       or couldn't tip one or didn't tip any */
    const cobj = await getobj('tip', tip_ok, GETOBJ_PROMPT);
    if (!cobj) return 0;                                     // ECMD_CANCEL

    /* normal case */
    if (is_container_otyp(cobj.otyp) || cobj.otyp === HORN_OF_PLENTY) {
        await tipcontainer_c(cobj);
        return 1;
    }
    /* assorted other cases */
    let spillage = null;
    const otyp = cobj.otyp;
    if ((otyp === TALLOW_CANDLE || otyp === WAX_CANDLE) && cobj.lamplit) {
        /* note "wax" even for tallow candles to avoid giving away info */
        spillage = 'wax';
    } else if ((otyp === POT_OIL && cobj.lamplit)
               || (otyp === OIL_LAMP && (cobj.age | 0) !== 0)
               || (otyp === MAGIC_LAMP && (cobj.spe | 0) !== 0)) {
        spillage = 'oil';
    } else if (otyp === CAN_OF_GREASE && cobj.spe > 0) {
        /* charge consumed below */
        spillage = 'grease';
    } else if (otyp === FOOD_RATION || otyp === CRAM_RATION
               || otyp === LEMBAS_WAFER) {
        spillage = 'crumbs';
    } else if (cobj.oclass === VENOM_CLASS) {
        spillage = 'venom';
    }
    if (spillage) {
        let buf = '';
        if (is_pool(u.ux, u.uy))
            buf = ` and gradually ${vtense(spillage, 'dissipate')}`;
        else if (is_lava(u.ux, u.uy))
            buf = ` and immediately ${vtense(spillage, 'burn')} away`;
        await pline(`Some ${spillage} ${vtense(spillage, 'spill')} onto the `
                    + `${surface(u.ux, u.uy)}${buf}.`);
        /* shop usage message comes after the spill message */
        if (otyp === CAN_OF_GREASE && cobj.spe > 0)
            await consume_obj_charge(cobj, true);
        /* something [useless] happened */
        return 1;
    }
    /* anything not covered yet */
    if (cobj.oclass === POTION_CLASS) /* can't pour potions... */
        await pline(`The ${xname(cobj)} ${otense(cobj, 'are')} securely sealed.`);
    else if (game.uarmh && cobj === game.uarmh)
        return await tiphat() ? 1 : 0;
    else if (otyp === STATUE)
        await pline('Nothing interesting happens.');
    else
        await pline('Nothing happens.');
    return 0;
}

// C ref: trap.c:5248 dountrap() -> :5258 could_untrap(TRUE, FALSE).
// webmaker() is include/mondata.h:147, a SPECIES test against PM_CAVE_SPIDER /
// PM_GIANT_SPIDER — there is no M1_WEBMAKER bit (0x400000 is M1_OVIPAROUS here,
// and a red dragon has it, which would silence the message).
async function dountrap() {
    const { could_untrap } = await import('./trap.js');
    if (!(await could_untrap(true, false))) return 0;

    // C ref: trap.c:5253 `untrap(FALSE, 0, 0, (struct obj *) 0)` (reads the
    // direction itself, then resolves the square).
    const { untrap } = await import('./trap.js');
    return await untrap(false);
}

// C ref: cmd.c rhack() `res = (*func)()` — run an extended command's ef_funct
// straight from its extcmdlist name.  number_pad binds plain letters to
// commands that have no non-'#' key of their own (j/#jump, l/#loot, u/#untrap,
// N/#name, ^N/#annotate), and rhack() dispatches them exactly as doextcmd()
// would.  Returns the ECMD_* result; an unmodelled command is a no-op.
export async function run_extcmd_by_name(txt) {
    const fn = HANDLERS[txt];
    return fn ? await fn() : 0;
}
