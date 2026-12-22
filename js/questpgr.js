// questpgr.js — quest-text pager (src/questpgr.c) plus the quest.c hooks that
// decide which message to deliver.
// C ref: src/questpgr.c (com_pager_core / qt_pager / convert_arg /
//        convert_line / deliver_by_pline / deliver_by_window), src/quest.c
//        (onquest / chat_with_leader / quest_talk / quest_chat), and the tty
//        NHW_MENU window display in win/tty/wintty.c for the "legacy" intro.

import { makeplural } from './plural.js';
import { game, hooks } from './gstate.js';
import { register_process_static } from './gstate.js';
import { undo_vars } from './undo.js';
import { s_suffix, just_an } from './hacklib.js';
import { nhgetch, xwaitforspace_quit } from './input.js';
import { NO_COLOR } from './terminal.js';
import { roles, rank_of, align_gname, align_gtitle, align_str } from './role.js';
import { A_LAWFUL, A_NEUTRAL, A_CHAOTIC, In_quest } from './const.js';
import { rn2 } from './rng.js';
import { docrt, flush_screen, topl_more, update_topl, impossible, display_nhwindow_message, putmsghistory, Deaf_hero, You_hear, yn_cmdq_answer, yn_cmdq_save, textwin_line } from './display.js';
import { remember_topl, yn_prompt_history, key2txt } from './display.js';
import { QUEST_SYNOPSIS } from './quest_synopsis_data.js';
import { renderWindowScreen } from './invent.js';
import { Blind } from './vision.js';
import { msound_of, MS_LEADER, MS_NEMESIS, MS_GUARDIAN,
         mflags2_of, M2_PNAME } from './monflags_data.js';
// Needed only by the questpgr.c block at the bottom of this file (quest_info,
// ldrname, neminame, guardname, is_quest_artifact): the numeric role fields
// (ldrnum/neminum/guardnum/questarti) are resolved out of QUEST_ROLE_DATA's
// formatted names through these two tables.
import { name_to_pmidx, monster_by_pmidx } from './makemon.js';
import { artilist } from './artifact.js';
// C ref: botl.c rank_of() — LEVEL-dependent rank. role.js's rank_of() ignores
// its level argument and always yields rank[0], which is only right at XL<=2;
// the readiness-gate texts below are delivered at XL>=14, where %r must be the
// hero's actual current title ("a Spelunker" at XL 20, not "a Digger").
import { rank_of as rank_at_level } from './exper.js';
import { exercise, adjalign } from './attrib.js';
import { A_WIS, UTOTYPE_NONE, UTOTYPE_PORTAL, UTOTYPE_RMPORTAL, MAGIC_PORTAL,
         STRAT_WAITMASK } from './const.js';
import { livelog_printf, LL_ACHIEVE } from './livelog.js';

// dat/quest.lua questtext.common.legacy.text; the last paragraph of
// questtext.common.pauper_legacy.text differs (LEGACY_PAUPER_TAIL).
const LEGACY_TEXT = [
    'It is written in the Book of %d:',
    '',
    '    After the Creation, the cruel god Moloch rebelled',
    '    against the authority of Marduk the Creator.',
    '    Moloch stole from Marduk the most powerful of all',
    '    the artifacts of the gods, the Amulet of Yendor,',
    '    and he hid it in the dark cavities of Gehennom, the',
    '    Under World, where he now lurks, and bides his time.',
    '',
    'Your %G %d seeks to possess the Amulet, and with it',
    'to gain deserved ascendance over the other gods.',
    '',
    'You, a newly trained %r, have been heralded',
    'from birth as the instrument of %d.  You are destined',
    'to recover the Amulet for your deity, or die in the',
    'attempt.  Your hour of destiny has come.  For the sake',
    'of us all:  Go bravely with %d!',
];
// pauper_legacy: lines 12-16 of the text (the `You, ...` paragraph).
const LEGACY_PAUPER_TAIL = [
    'You, an untrained %r, have been unable to adequately',
    'prepare to be the instrument of %d.  Nevertheless, you',
    'are destined to recover the Amulet for your deity, or die',
    'in the attempt.  Your hour of destiny has come.  For the',
    'sake of us all:  Go bravely with %d!',
];

// alignment-index (0 lawful, 1 neutral, 2 chaotic) → A_* value
function alignTypeFromIndex(idx) {
    if (idx === 0) return A_LAWFUL;
    if (idx === 2) return A_CHAOTIC;
    return A_NEUTRAL;
}

// C ref: questpgr.c convert_arg/convert_line — substitute %-codes.
function convert_line(line, rolenum, alignType, female) {
    const deity = align_gname(rolenum, alignType);
    const gtitle = align_gtitle(rolenum, alignType);
    const rank = rank_of(1, rolenum, female);
    // %d=deity, %G=god/goddess, %r=rank.  Order matters only in that
    // each code is replaced literally with no further interpretation.
    return line
        .replace(/%G/g, gtitle)
        .replace(/%r/g, rank)
        .replace(/%d/g, deity);
}

// Render the "legacy" intro exactly like a tty NHW_MENU window: the
// lines are centered with offx = max(10, cols - (maxlen+1) - 1), each
// line preceded by one space (so text starts at column offx+1), and a
// plain "--More--" prompt on the row after the last line at column
// offx+1.  C ref: wintty.c tty_display_nhwindow + process_text_window.
export async function com_pager_legacy() {
    quest_lua_init();
    const g = game;
    const disp = g.nhDisplay;
    if (!disp?.putstr) return;

    const rolenum = roles.findIndex((r) => r.mnum === (g.urole?.mnum));
    const role = rolenum >= 0 ? rolenum : (g.initrole | 0);
    const alignType = alignTypeFromIndex(g.initalign);
    const female = !!g.flags?.female;

    // C ref: allmain.c com_pager(u.uroleplay.pauper ? "pauper_legacy" : "legacy").
    const text = g.u?.uroleplay?.pauper
        ? [...LEGACY_TEXT.slice(0, 12), ...LEGACY_PAUPER_TAIL] : LEGACY_TEXT;
    const lines = text.map((l) => convert_line(l, role, alignType, female));

    // maxcol mirrors tty_putstr: strlen(str)+1 over all lines.
    let maxcol = 0;
    for (const l of lines)
        if (l.length + 1 > maxcol) maxcol = l.length + 1;

    const cols = 80;
    // C ref: wintty.c tty_display_nhwindow NHW_MENU offx — the recorder build
    // defines H2344_BROKEN, so offx = min(min(82, cols/2), cols-maxcol-1)
    // (NOT the max(10,...) form).  The longer Samurai deity ("Amaterasu
    // Omikami") pushes offx below 10, which the H2344 path allows.
    let offx = Math.min(Math.min(82, Math.floor(cols / 2)), cols - maxcol - 1);
    if (offx < 0) offx = 0;
    // C ref: tty_display_nhwindow(): `|| !iflags.menu_overlay` forces offx 0 and
    // (offy 0) term_clear_screen(); process_text_window() then prints each line
    // at column 0 with no leading space, the --More-- at column 1.
    const overlay = (g.flags?.menu_overlay ?? g.iflags?.menu_overlay) !== false;
    if (!overlay) { offx = 0; disp.clearScreen(); }
    // The leading space printed for each menu line shifts text to offx+1.
    const textCol = overlay ? offx + 1 : 0;

    // The legend is a tty NHW_MENU window overlaying the already-drawn map.
    // With menu_overlay on (offx != 0/10) it does NOT clear the whole screen:
    // WIN_MESSAGE (row 0) is cleared, and each menu row clears columns
    // offx..end before writing.  So map content left of offx survives and
    // shows through; map content under the legend is erased.
    // C ref: wintty.c tty_display_nhwindow / process_text_window.
    const blankCols = (row) => {
        for (let c = offx; c < cols; c++) disp.setCell(c, row, ' ', NO_COLOR, 0);
    };
    for (let c = 0; c < cols; c++) disp.setCell(c, 0, ' ', NO_COLOR, 0); // WIN_MESSAGE
    g._pending_message = '';    // tty_clear_nhwindow(WIN_MESSAGE): row 0 is now blank

    const moreRow = lines.length; // row immediately after the last line
    for (let i = 0; i < lines.length; i++) {
        blankCols(i);
        if (lines[i]) disp.putstr(textCol, i, textwin_line(lines[i]), NO_COLOR, 0);
    }
    blankCols(moreRow);
    const moreCol = offx + 1;
    disp.putstr(moreCol, moreRow, '--More--', NO_COLOR, 0);
    disp.setCursor(moreCol + 8, moreRow);

    // C ref: win/tty/wintty.c dmore() -> getline.c xwaitforspace(quitchars):
    // only space/return/escape dismiss a text window's --More--; any other
    // key just rings the bell and leaves the window up.
    for (;;) {
        const c = await nhgetch();
        if (xwaitforspace_quit(c)) break;
    }
    // C ref: questpgr.c com_pager_core() — the `synopsis` bypasses delivery and
    // goes to putmsghistory() so ^P can recall it.
    putmsghistory(qt_convert_line(QUEST_SYNOPSIS.common.legacy), false);
}

// ════════════════════════════════════════════════════════════════════════
// Quest text.  C ref: questpgr.c com_pager_core/qt_pager/com_pager (which read
// dat/quest.lua) + quest.c's onquest()/quest_talk()/quest_chat() hooks that
// choose which msgid to deliver.
// ════════════════════════════════════════════════════════════════════════

// C ref: dat/quest.lua `questtext`, transcribed verbatim (the %-codes are
// resolved at delivery time by convert_arg/qt_convert_line below).  `o` is
// C's howtoput2i[] index for the entry's `output =` field (questpgr.c
// com_pager_core): 1 = pline, 2 = text window, 3 = menu; absent = "default",
// which com_pager_core promotes to a window when the text has >1 line.
// `l` is the array form (discourage/encourage/guardtalk_*): C picks one entry
// with rn2(nelems).  common.legacy/pauper_legacy live in LEGACY_TEXT above and
// TEST_PATTERN is a debug entry, so all three are omitted here.
const QUEST_TEXT = {
    common: {
        angel_cuss: { l: [
            "\"Repent, and thou shalt be saved!\"",
            "\"Thou shalt pay for thine insolence!\"",
            "\"Very soon, my child, thou shalt meet thy maker.\"",
            "\"The great %D has sent me to make you pay for your sins!\"",
            "\"The wrath of %D is now upon you!\"",
            "\"Thy life belongs to %D now!\"",
            "\"Dost thou wish to receive thy final blessing?\"",
            "\"Thou art but a godless void.\"",
            "\"Thou art not worthy to seek the Amulet.\"",
            "\"No one expects the Spanish Inquisition!\"",
            "\"Judgment hath been passed upon thee, %p.\"",
            "\"Thy reckoning is at hand, %p.\"",
            "\"Thou shalt be brought before %D for thy crimes!\"",
            "\"With %D as my witness, I shall strike thee down.\"",
        ] },
        banished: { o: 2, t: [
            "\"You have betrayed all those who hold allegiance to %d, as you once did.",
            "My allegiance to %d holds fast and I cannot condone or accept what you",
            "have done.",
            "",
            "Leave this place.  You shall never set foot at %H again.",
            "That which you seek is now lost forever, for without the Bell of Opening,",
            "you will never be able to enter the place where he who has the Amulet",
            "resides.",
            "",
            "Go now!  You are banished from this place.",
        ] },
        demon_cuss: { l: [
            "\"I first mistook thee for a statue, when I regarded thy head of stone.\"",
            "\"Come here often?\"",
            "\"Doth pain excite thee?  Wouldst thou prefer the whip?\"",
            "\"Thinkest thou it shall tickle as I rip out thy lungs?\"",
            "\"Eat slime and die!\"",
            "\"Go ahead, fetch thy mama!  I shall wait.\"",
            "\"Go play leapfrog with a herd of unicorns!\"",
            "\"Hast thou been drinking, or art thou always so clumsy?\"",
            "\"This time I shall let thee off with a spanking, but let it not happen again.\"",
            "\"I've met smarter (and prettier) acid blobs.\"",
            "\"Look!  Thy bootlace is undone!\"",
            "\"Mercy!  Dost thou wish me to die of laughter?\"",
            "\"Run away!  Live to flee another day!\"",
            "\"Thou hadst best fight better than thou canst dress!\"",
            "\"Twixt thy cousin and thee, Medusa is the prettier.\"",
            "\"Methinks thou wert unnaturally stirred by yon corpse back there, eh, varlet?\"",
            "\"Up thy nose with a rubber hose!\"",
            "\"Verily, thy corpse could not smell worse!\"",
            "\"Wait!  I shall polymorph into a grid bug to give thee a fighting chance!\"",
            "\"Why search for the Amulet?  Thou wouldst but lose it, cretin.\"",
            "\"Thou ought to be a comedian, thy skills are so laughable!\"",
            "\"Thy gaze is so vacant, I thought thee a floating eye!\"",
            "\"Thy head is unfit for a mind flayer to munch upon!\"",
            "\"Only thy reflection could love thee!\"",
            "\"Hast thou considered masking thine odour?\"",
            "\"Hold! Thy face is a most exquisite torture!\"",
            "\"I should fart in thy direction, but it might improve thy smell!\"",
        ] },
        quest_complete_no_bell: { t: [
            "\"The silver bell which was hoarded by %n will be",
            "essential in locating the Amulet of Yendor.\"",
        ] },
        quest_portal: { o: 1, t: [
            "You receive a faint telepathic message from %l:",
            "Your help is urgently needed at %H!",
            "Look for a ...ic transporter.",
            "You couldn't quite make out that last message.",
        ] },
        quest_portal_again: { t: ["You again sense %l pleading for help."] },
        quest_portal_demand: { t: ["You again sense %l demanding your attendance."] },
    },
    Arc: {
        assignquest: { o: 2, t: [
            "\"Grave times have befallen the college, for %na has",
            "stolen %o.  Without it, the board of directors of",
            "the university will soon have no choice but to revoke our research grants.",
            "",
            "\"You must locate the entrance to %i.  Within it,",
            "you will find %n.",
            "",
            "\"You must then defeat %n and return %o",
            "to me.",
            "",
            "\"Only in this way will we be able to prevent the budget cuts that could",
            "close this college.",
            "",
            "\"May the wisdom of %d be your guide.\"",
        ] },
        badalign: { o: 2, t: [
            "\"%pC!  I've heard that you've been using sloppy techniques.  Your",
            "results lately can hardly be called suitable for %ra!",
            "",
            "\"How could you have strayed from the %a path?  Go from here, and come",
            "back only when you have purified yourself.\"",
        ] },
        badlevel: { o: 2, t: [
            "\"%p, you are yet too inexperienced to undertake such a demanding",
            "quest.  A mere %r could not possibly face the rigors demanded and",
            "survive.  Go forth, and come here again when your adventures have further",
            "taught you.\"",
        ] },
        discourage: { l: [
            "\"Try your best, %p.  You cannot defeat me.\"",
            "\"I shall rend the flesh from your body whilst you still breathe!\"",
            "\"First you, %p, then I shall destroy your mentor, %l.\"",
            "\"Tiring yet, %p?  I draw my power from my master and cannot falter!\"",
            "\"I shall rend thy soul from thy body and consume it!\"",
            "\"You are far too %a -- it weakens you.  You shall die in this place.\"",
            "\"%d has forsaken you!  You are lost now!\"",
            "\"A mere %r cannot hope to defeat me!\"",
            "\"If you are the best %l can send, I have nothing to fear.\"",
            "\"Die %c!  I shall exhibit your carcass as a trophy.\"",
        ] },
        encourage: { l: [
            "\"Beware, for %n is powerful and cunning.\"",
            "\"To locate the entrance to %i, you must pass many traps.\"",
            "\"A %nt may be vulnerable to attacks by magical cold.\"",
            "\"Call upon %d when you encounter %n.\"",
            "\"You must destroy %n.  It will pursue you otherwise.\"",
            "\"%oC is a mighty talisman.  With it you can destroy %n.\"",
            "\"Go forth with the blessings of %d.\"",
            "\"I will have my %gP watch for your return.\"",
            "\"Remember not to stray from the true %a path.\"",
            "\"You may be able to sense %o when you are near.\"",
        ] },
        firsttime: { o: 2, t: [
            "You are suddenly in familiar surroundings.  The buildings in the distance",
            "seem to be those of your old alma mater, but something is wrong.  It feels",
            "as if there has been a riot recently, or %H has",
            "been under siege.",
            "",
            "All of the windows are boarded up, and there are objects scattered around",
            "the entrance.",
            "",
            "Strange forbidding shapes seem to be moving in the distance.",
        ] },
        goal_alt: { t: ["You have returned to %ns lair."] },
        goal_first: { o: 2, t: [
            "A strange feeling washes over you, and you think back to things you",
            "learned during the many lectures of %l.",
            "",
            "You realize the feeling must be the presence of %o.",
        ] },
        goal_next: { t: ["The familiar presence of %o is in the ether."] },
        gotit: { o: 2, t: [
            "The power of %o flows through your body!  You feel",
            "as if you could now take on the Wizard of Yendor himself and win, but",
            "you know you must return %o to %l.",
        ] },
        guardtalk_after: { l: [
            "\"Did you see Lash LaRue in 'Song of Old Wyoming' the other night?\"",
            "\"Hey man, got any potions of hallucination for sale?\"",
            "\"I guess you are guaranteed to make full professor now.\"",
            "\"So, what was worse, %n or your entrance exams?\"",
            "\"%oC is impressive, but nothing like the bones I dug up!\"",
        ] },
        guardtalk_before: { l: [
            "\"Did you see Lash LaRue in 'Song of Old Wyoming' the other night?\"",
            "\"Hey man, got any potions of hallucination for sale?\"",
            "\"Did you see the artifact %l brought back from the last dig?\"",
            "\"So what species do *you* think we evolved from?\"",
            "\"So you're %ls prize pupil!  I don't know what he sees in you.\"",
        ] },
        hasamulet: { o: 2, t: [
            "\"Congratulations, %p.  I wondered if anyone could prevail against",
            "the Wizard and the minions of Moloch.  Now, you must embark on one",
            "final adventure.",
            "",
            "\"Take the Amulet, and find your way onto the Astral Plane.",
            "There you must find the altar of %d and sacrifice the",
            "Amulet on that altar to fulfill your destiny.",
            "",
            "\"Remember, your path now should always be upwards.\"",
        ] },
        killed_nemesis: { t: ["The body of %n dissipates in a cloud of noxious fumes."] },
        leader_first: { o: 2, t: [
            "\"Finally you have returned, %p.  You were always",
            "my most promising student.  Allow me to see if you are ready for the",
            "most difficult task of your career.\"",
        ] },
        leader_last: { o: 2, t: [
            "\"%p, you have failed us.  All of my careful training has been in",
            "vain.  Begone!  Your tenure at this college has been revoked!",
            "",
            "\"You are a disgrace to the profession!\"",
        ] },
        leader_next: { t: [
            "\"Again, %p, you stand before me.",
            "Let me see if you have gained experience in the interim.\"",
        ] },
        leader_other: { t: [
            "\"Once more, %p, you have returned from the field.",
            "Are you finally ready for the task that must be accomplished?\"",
        ] },
        locate_first: { o: 2, t: [
            "A plain opens before you.  Beyond the plain lies a foreboding edifice.",
            "",
            "You have the feeling that you will soon find the entrance to",
            "%i.",
        ] },
        locate_next: { t: ["Once again, you are near the entrance to %i."] },
        nemesis_first: { o: 2, t: [
            "\"So, %p, you think that you can succeed in recovering",
            "%o, when your teacher, %l, has already failed.",
            "",
            "\"Come, try your best!  I shall destroy you, and gnaw on your bones.\"",
        ] },
        nemesis_next: { o: 2, t: [
            "\"Again you try to best me, eh %p?  Well, you shall fail again.",
            "",
            "\"You shall never recover %o.",
            "",
            "\"I shall bear your soul to the Plane of Origins for my master's pleasure.\"",
        ] },
        nemesis_other: { t: ["\"You persist yet %p!  Good.  Now, you shall die!\""] },
        nemesis_wantsit: { t: [
            "\"I shall have %o from you, %p, then feast",
            "upon your entrails!\"",
        ] },
        nexttime: { t: ["Once again, you are back at %H."] },
        offeredit: { o: 2, t: [
            "%lC touches %o briefly, gazes into it,",
            "then smiles at you and says:",
            "",
            "\"Well done, %p.  You have defeated %n and",
            "recovered %o.  But I fear that it shall never be safe",
            "here.",
            "",
            "Please take %o with you.  You, %p, can",
            "guard it now far better than I.",
            "",
            "May the blessings of %d follow you and guard you.\"",
        ] },
        offeredit2: { o: 2, t: [
            "\"Careful, %p!  %oC might break, and that would be",
            "a tragic loss.  You are its keeper now, and the time has come to",
            "resume your search for the Amulet.  %Z await your",
            "return through the magic portal that brought you here.\"",
        ] },
        othertime: { t: [
            "You are back at %H.",
            "You have an odd feeling this may be the last time you ever come here.",
        ] },
        posthanks: { o: 2, t: [
            "\"Welcome back, %p.  Have you progressed with your quest to",
            "regain the Amulet of Yendor for %d?\"",
        ] },
    },
    Bar: {
        assignquest: { o: 2, t: [
            "\"The world is in great need of your assistance, %p.",
            "",
            "\"About six months ago, I learned that a mysterious sorcerer, known",
            "as %n, had begun to gather a large group of cutthroats and brigands",
            "about %ni.",
            "",
            "\"At about the same time, these people you once rode with `liberated' a",
            "potent magical talisman, %o, from a Turanian caravan.",
            "",
            "\"%nC and %nj Black Horde swept down upon %i and defeated",
            "the people there, driving them out into the desert.  He has taken",
            "%o, and seeks to bend it to %nj will.  I detected the",
            "subtle changes in the currents of fate, and joined these people.",
            "Then I sent forth a summons for you.",
            "",
            "\"If %n can bend %o to %nj will, he will become",
            "almost indestructible.  He will then be able to enslave the minds of",
            "men across the world.  You are the only hope.  The gods smile upon you,",
            "and with %d behind you, you alone can defeat %n.",
            "",
            "\"You must go to %i.  From there, you can track down",
            "%n, defeat %ni, and return %o to us.  Only",
            "then will the world be safe.\"",
        ] },
        badalign: { o: 2, t: [
            "\"%pC!  You have wandered from the path of the %a!",
            "If you attempt to overcome %n in this state, he will surely",
            "enslave your soul.  Your only hope, and ours, lies in your purification.",
            "Go forth, and return when you feel ready.\"",
        ] },
        badlevel: { o: 2, t: [
            "\"%p, I fear that you are as yet too inexperienced to face",
            "%n.  Only %Ra with the help of %d could ever hope to",
            "defeat %ni.\"",
        ] },
        discourage: { l: [
            "\"My pets will dine on your carcass tonight!\"",
            "\"You are a sorry excuse for %ra.\"",
            "\"Run while you can, %c.  My next spell will be your last.\"",
            "\"I shall use your very skin to bind my next grimoire.\"",
            "\"%d cannot protect you now.  Here, you die.\"",
            "\"Your %a nature makes you weak.  You cannot defeat me.\"",
            "\"Come, %c.  I shall kill you, then unleash the horde on your tribe.\"",
            "\"Once you are dead, my horde shall finish off %l, and your tribe.\"",
            "\"Fight, %c, or are you afraid of the mighty %n?\"",
            "\"You have failed, %c.  Now, my victory is complete.\"",
        ] },
        encourage: { l: [
            "\"%nC is strong in the dark arts, but not immune to cold steel.\"",
            "\"Remember that %n is a great sorcerer.  He lived in the time of Atlantis.\"",
            "\"If you fail, %p, I will not be able to protect these people long.\"",
            "\"To enter %i, you must be very stealthy.  The horde will be on guard.\"",
            "\"Call upon %d in your time of need.\"",
            "\"May %d protect you, and guide your steps.\"",
            "\"If you can lay hands upon %o, carry it for good fortune.\"",
            "\"I cannot stand against %ns sorcery.  But %d will help you.\"",
            "\"Do not fear %n.  I know you can defeat %ni.\"",
            "\"You have a great road to travel, %p, but only after you defeat %n.\"",
        ] },
        firsttime: { o: 2, t: [
            "Warily you scan your surroundings, all of your senses alert for signs",
            "of possible danger.  Off in the distance, you can %x the familiar shapes",
            "of %H.",
            "",
            "But why, you think, should %l be there?",
            "",
            "Suddenly, the hairs on your neck stand on end as you detect the aura of",
            "evil magic in the air.",
            "",
            "Without thought, you ready your weapon, and mutter under your breath:",
            "",
            "    \"By %d, there will be blood spilt today.\"",
        ] },
        goal_first: { o: 2, t: [
            "The hairs on the nape of your neck lift as you sense an energy in the",
            "very air around you.  You fight down a primordial panic that seeks to",
            "make you turn and run.  This is surely the lair of %n.",
        ] },
        goal_next: { t: ["Yet again you feel the air around you heavy with malevolent magical energy."] },
        gotit: { o: 2, t: [
            "As you pick up %o, you feel the power of it",
            "flowing through your hands.  It seems to be in two or more places",
            "at once, even though you are holding it.",
        ] },
        guardtalk_after: { l: [
            "\"The battles here have been good -- our enemies' blood soaks the soil!\"",
            "\"Remember that glory is crushing your enemies beneath your feet!\"",
            "\"Times will be good again, now that the horde is vanquished.\"",
            "\"You have brought our clan much honor in defeating %n.\"",
            "\"You will be a worthy successor to %l.\"",
        ] },
        guardtalk_before: { l: [
            "\"The battles here have been good -- our enemies' blood soaks the soil!\"",
            "\"Remember that glory is crushing your enemies beneath your feet!\"",
            "\"There has been little treasure to loot, since the horde arrived.\"",
            "\"The horde is mighty in numbers, but they have little courage.\"",
            "\"%lC is a strange one, but he has helped defend us.\"",
        ] },
        hasamulet: { o: 2, t: [
            "\"This is wondrous, %p.  I feared that you could not possibly",
            "succeed in your quest, but here you are in possession of the Amulet",
            "of Yendor!",
            "",
            "\"I have studied the texts of the magi constantly since you left.  In",
            "the Book of Skelos, I found this:",
            "",
            "    %d will cause a child to be sent into the world.  This child is to",
            "    be made strong by trial of battle and magic, for %d has willed it so.",
            "    It is said that the child of %d will recover the Amulet of Yendor",
            "    that was stolen from the Creator at the beginning of time.",
            "",
            "\"As you now possess the amulet, %p, I suspect that the Book",
            "speaks of you.",
            "",
            "    The child of %d will take the Amulet, and travel to the Astral",
            "    Plane, where the Great Temple of %d is to be found.  The Amulet",
            "    will be sacrificed to %d, there on %dJ altar.  Then the child will",
            "    stand by %d as champion of all %cP for eternity.",
            "",
            "\"This is all I know, %p.  I hope it will help you.\"",
        ] },
        killed_nemesis: { o: 2, t: [
            "%nC falls to the ground, and utters a last curse at you.  Then %nj",
            "body fades slowly, seemingly dispersing into the air around you.  You",
            "slowly become aware that the overpowering aura of magic in the air has",
            "begun to fade.",
        ] },
        leader_first: { o: 2, t: [
            "\"Ah, %p.  You have returned at last.  The world is in dire",
            "need of your help.  There is a great quest you must undertake.",
            "",
            "\"But first, I must see if you are ready to take on such a challenge.\"",
        ] },
        leader_last: { o: 2, t: [
            "\"Pah!  You have betrayed the gods, %p.  You will never attain",
            "the glory which you aspire to.  Your failure to follow the true path has",
            "closed this future to you.",
            "",
            "\"I will protect these people as best I can, but soon %n will overcome",
            "me and destroy all who once called you %s.  Now begone!\"",
        ] },
        leader_next: { t: ["\"%p, you are back.  Are you ready now for the challenge?\""] },
        leader_other: { t: ["\"Again, you stand before me, %p.  Surely you have prepared yourself.\""] },
        locate_first: { o: 2, t: [
            "The scent of water comes to you in the desert breeze.  You know that",
            "you have located %i.",
        ] },
        locate_next: { t: ["Yet again you have a chance to infiltrate %i."] },
        nemesis_first: { o: 2, t: [
            "\"So.  This is what that second rate sorcerer %l sends to do %lj bidding.",
            "I have slain many before you.  You shall give me little sport.",
            "",
            "\"Prepare to die, %c.\"",
        ] },
        nemesis_next: { t: ["\"I have wasted too much time on you already.  Now, you shall die.\""] },
        nemesis_other: { t: ["\"You return yet again, %c!  Are you prepared for death now?\""] },
        nemesis_wantsit: { t: [
            "\"I shall have %o back, you pitiful excuse for %ca.",
            "And your life as well.\"",
        ] },
        nexttime: { t: [
            "Once again, you near %H.  You know that %l",
            "will be waiting.",
        ] },
        offeredit: { o: 2, t: [
            "When %l sees %o, he smiles, and says:",
            "",
            "    Well done, %p.  You have saved the world from certain doom.",
            "    What, now, should be done with %o?",
            "",
            "    These people, brave as they are, cannot hope to guard it from",
            "    other sorcerers who will detect it, as surely as %n did.",
            "",
            "    Take %o with you, %p.  It will guard you in",
            "    your adventures, and you can best guard it.  You embark on a",
            "    quest far greater than you realize.",
            "",
            "    Remember me, %p, and return when you have triumphed.  I",
            "    will tell you then of what you must do.  You will understand when the",
            "    time comes.",
        ] },
        offeredit2: { o: 2, t: [
            "%l gazes reverently at %o, then back at you.",
            "",
            "\"You are its keeper now, and the time has come to resume your search",
            "for the Amulet.  %Z await your return through the",
            "magic portal which brought you here.\"",
        ] },
        othertime: { t: [
            "Again, and you think possibly for the last time, you approach",
            "%H.",
        ] },
        posthanks: { t: ["\"Tell us, %p, have you fared well on your great quest?\""] },
    },
    Cav: {
        assignquest: { o: 2, t: [
            "\"You are indeed ready now, %p.  I shall tell you a tale of",
            "great suffering among your people:",
            "",
            "\"Shortly after you left on your vision quest, the caves were invaded by",
            "the creatures sent against us by %n.",
            "",
            "\"She, herself, could not attack us due to her great size, but her minions",
            "have harassed us ever since.  In the first attacks, many died, and the",
            "minions of %n managed to steal %o.",
            "They took it to %i and there, none of our",
            "%g warriors have been able to go.",
            "",
            "\"You must find %i, and within it wrest",
            "%o from %n.  She guards it as",
            "jealously as she guards all treasures she attains.  But with it,",
            "we can make our caves safe once more.",
            "",
            "\"Please, %p, recover %o for us, and return it here.\"",
        ] },
        badalign: { o: 2, t: [
            "\"%pC!  You have deviated from my teachings.  You no longer follow",
            "the path of the %a as you should.  I banish you from these caves, to",
            "go forth and purify yourself.  Then, you might be able to accomplish this",
            "quest.\"",
        ] },
        badlevel: { o: 2, t: [
            "\"Alas, %p, you are as yet too inexperienced to embark upon such",
            "a difficult quest as that I propose to give you.",
            "",
            "\"%rA could not possibly survive the rigors demanded to find",
            "%i, never mind to confront %n herself.",
            "",
            "\"Adventure some more, and you will learn the skills you will require.",
            "%d decrees it.\"",
        ] },
        discourage: { l: [
            "\"You are weak, %c.  No challenge for the Mother of all Dragons.\"",
            "\"I grow hungry, %r.  You look like a nice appetizer!\"",
            "\"Join me for lunch?  You're the main course, %c.\"",
            "\"With %o, I am invincible!  You cannot succeed.\"",
            "\"Your mentor, %l has failed.  You are nothing to fear.\"",
            "\"You shall die here, %c.  %rA cannot hope to defeat me.\"",
            "\"You, a mere %r challenge the might of %n?  Hah!\"",
            "\"I am the Mother of all Dragons!  You cannot hope to defeat me.\"",
            "\"My claws are sharp now.  I shall rip you to shreds!\"",
            "\"%d has deserted you, %c.  This is my domain.\"",
        ] },
        encourage: { l: [
            "\"%nC is immune to her own breath weapons. You should use magic upon her that she does not use herself.\"",
            "\"When you encounter %n, call upon %d for assistance.\"",
            "\"There will be nowhere to hide inside %ns inner sanctum.\"",
            "\"Your best chance with %n will be to keep moving.\"",
            "\"Do not be distracted by the great treasures in %ns lair. Concentrate on %o.\"",
            "\"%oC is the only object that %n truly fears.\"",
            "\"Do not be fooled by %ns size.  She is fast, and it is rumored that she uses magic.\"",
            "\"I would send a party of %gP with you, but we will need all of our strength to defend ourselves.\"",
            "\"Remember, be %a at all times.  This is your strength.\"",
            "\"If only we had an amulet of reflection, this would not have happened.\"",
        ] },
        firsttime: { o: 2, t: [
            "You descend through a barely familiar stairwell that you remember",
            "%l showing you when you embarked upon your vision quest.",
            "",
            "You arrive back at %H, but something seems",
            "wrong here.  The usual smoke and glowing light of the fires of the",
            "outer caves are absent, and an uneasy quiet fills the damp air.",
        ] },
        goal_first: { o: 2, t: [
            "You find yourself in a large cavern, with neatly polished walls, that",
            "nevertheless show signs of being scorched by fire.",
            "",
            "Bones litter the floor, and there are objects scattered everywhere.",
            "The air is close with the stench of sulphurous fumes.",
            "",
            "%nC is clearly visible, but %nh seems to be asleep.",
        ] },
        goal_next: { t: ["Once again, you find yourself in the lair of %n."] },
        gotit: { o: 2, t: [
            "As you pick up %o it seems heavy at first, but as you",
            "hold it strength flows into your arms.",
            "",
            "You suddenly feel full of power, as if nothing could possibly stand",
            "in your path.",
        ] },
        guardtalk_after: { l: [
            "\"The rains have returned and the land grows lush again.\"",
            "\"Peace has returned, give thanks to %d!\"",
            "\"Welcome back!  Did you find %o?\"",
            "\"So, %p, tell us the story of your fight with %n.\"",
            "\"%lC grows old.  Perhaps you will guide us after he ascends.\"",
        ] },
        guardtalk_before: { l: [
            "\"We have not been able to gather as much food since the Giants sealed off our access to the outer world.\"",
            "\"Since %n sent her minions, we have been constantly fighting.\"",
            "\"I have heard your vision quest was successful.  Is this so?\"",
            "\"So, tell me, %p, how have you fared?\"",
            "\"%lC grows old.  We know not who will guide us after he ascends.\"",
        ] },
        hasamulet: { o: 2, t: [
            "\"You have been successful, I see, %p.",
            "",
            "\"Now that the Amulet of Yendor is yours, here is what you must do:",
            "",
            "\"Journey upwards to the open air.  The Amulet you carry will then",
            "take you into the Astral Planes, where the Great Temple of %d",
            "casts its influence throughout our world.",
            "",
            "\"Sacrifice the Amulet on the altar.  Thus shall %d become supreme!\"",
        ] },
        killed_nemesis: { t: [
            "%nC sinks to the ground, her heads flailing about.",
            "As she dies, a cloud of noxious fumes billows about her.",
        ] },
        leader_first: { o: 2, t: [
            "\"You have returned from your vision quest, %p.  Thank %d.",
            "",
            "\"We are in dire need of your help, my %S.",
            "",
            "\"But first, I must see if you are yet capable of the quest I would",
            "ask you to undertake.\"",
        ] },
        leader_last: { o: 2, t: [
            "\"%pC!  You have sealed our fate.  You seem unable to reform yourself,",
            "so I must select another to take your place.",
            "",
            "\"Begone from %H!  You have betrayed us by choosing",
            "the path of the %C over the true path of the %L.",
            "",
            "\"You no longer live in our eyes.\"",
        ] },
        leader_next: { t: ["\"Again, you return to us, %p.  Let me see if you are ready now.\""] },
        leader_other: { t: ["\"Ah, %p.  Are you finally ready?\""] },
        locate_first: { o: 2, t: [
            "You %x many large claw marks on the ground.  The tunnels ahead",
            "of you are larger than most of those in any cave complex you have",
            "ever been in before.",
            "",
            "Your nose detects the smell of carrion from within, and bones litter",
            "the sides of the tunnels.",
        ] },
        locate_next: { t: ["Once again, you approach %i."] },
        nemesis_first: { o: 2, t: [
            "\"So, follower of %l, you seek to invade the lair of",
            "%n.  Only my meals are allowed down here.  Prepare",
            "to be eaten!\"",
        ] },
        nemesis_next: { t: [
            "\"So, again you face me, %c.  No one has ever before escaped me.",
            "Now I shall kill you.\"",
        ] },
        nemesis_other: { t: ["\"You are getting annoying, %c.  Prepare to die.\""] },
        nemesis_wantsit: { t: ["\"I'll have %o from you, %c.  You shall die.\""] },
        nexttime: { t: ["Once again, you arrive back at %H."] },
        offeredit: { o: 2, t: [
            "%lC glimpses %o in your possession.",
            "He smiles and says:",
            "",
            "    You have done it!  We are saved.  But I fear that %o",
            "    will always be a target for %C forces who will want it for their",
            "    own.",
            "",
            "    To prevent further trouble, I would like you, %p,",
            "    to take %o away with you.  It will help you as you",
            "    quest for the Amulet of Yendor.",
        ] },
        offeredit2: { o: 2, t: [
            "%l grasps %o proudly for a moment, then looks at you.",
            "",
            "\"You are its keeper now, and the time has come to resume your search",
            "for the Amulet.  %Z await your return through the",
            "magic portal which brought you here.\"",
        ] },
        othertime: { t: [
            "For some reason, you think that this may be the last time you will",
            "enter %H.",
        ] },
        posthanks: { t: [
            "\"%pC!  Welcome back.",
            "How goes your quest to recover the Amulet for %d?\"",
        ] },
    },
    Hea: {
        assignquest: { o: 2, t: [
            "For the first time, you sense a smile on %ls face.",
            "",
            "    \"You have indeed learned as much as we can teach you in preparation",
            "    for this task.  Let me tell you what I know of the symptoms and hope",
            "    that you can provide a cure.",
            "",
            "    \"A short while ago, the dreaded %nt was fooled by the gods",
            "    into thinking that %nh could use %o to find a",
            "    cure for old age.  Think of it, eternal youth!  But %nj good",
            "    health is accomplished by drawing the health from those around %ni.",
            "",
            "    \"He has exhausted %nj own supply of healthy people and now %nh seeks to",
            "    extend %nj influence into our world.  You must recover from %ni",
            "    %o and break the spell.",
            "",
            "    \"You must travel into the swamps to %i, and from there",
            "    follow the trail to %ns island lair.  Be careful.\"",
        ] },
        badalign: { o: 2, t: [
            "\"You have learned much of the remedies that benefit, but you must also",
            "know which physic for which ail.  That is why %ds teachings are a",
            "part of your training.",
            "",
            "\"Return to us when you have healed thyself.\"",
        ] },
        badlevel: { o: 2, t: [
            "\"Alas, %p, you are yet too inexperienced to deal with the rigors",
            "of such a task.  You must be able to draw on the knowledge of botany,",
            "alchemy and veterinary practices before I can send you on this quest ",
            "with good conscience.",
            "",
            "\"Return when you wear %Ra's caduceus.\"",
        ] },
        discourage: { l: [
            "\"They might as well give scalpels to wizards as to let you try to use %o!\"",
            "\"If I could strike %l, surrounded by %lj %gP, imagine what I can do to you here by yourself.\"",
            "\"I will put my %Rp to work making a physic out of your ashes.\"",
            "\"As we speak, Hades gathers your patients to join you.\"",
            "\"After I'm done with you, I'll destroy %l as well.\"",
            "\"You will have to kill me if you ever hope to leave this place.\"",
            "\"I will impale your head on my caduceus for all to see.\"",
            "\"There is no materia medica in your sack which will cure you of me!\"",
            "\"Do not fight too hard, I want your soul strong, not weakened!\"",
            "\"You should have stopped studying at veterinary.\"",
        ] },
        encourage: { l: [
            "\"Remember, %p, to always wash your hands before operating.\"",
            "\"%nC has no real magic of %nj own.  To this %nh is vulnerable.\"",
            "\"If you have been true to %d, you can draw on the power of %o.\"",
            "\"Bring with you antidotes for poisons.\"",
            "\"Remember this, %n can twist the powers of %o to hurt instead of heal.\"",
            "\"I have sent for Chiron, but I am afraid he will come too late.\"",
            "\"Maybe when you return the snakes will once again begin to shed.\"",
            "\"The plague grows worse as we speak.  Hurry, %p!\"",
            "\"Many times %n has caused trouble in these lands.  It is time that %nh was eradicated like the diseases %nh has caused.\"",
            "\"With but one eye, %n should be easy to blind.  Remember this.\"",
        ] },
        firsttime: { o: 2, t: [
            "What sorcery has brought you back to %H?  The smell",
            "of fresh funeral pyres tells you that something is amiss with the healing",
            "powers that used to practice here.",
            "",
            "No rhizotomists are tending the materia medica gardens, and where are the",
            "common folk who used to come for the cures?",
            "",
            "You know that you must quickly make your way to the collegium, and",
            "%ls iatreion, and find out what has happened in your absence.",
        ] },
        goal_first: { o: 2, t: [
            "You stand within sight of the infamous Isle of %n.  Even",
            "the words of %l had not prepared you for this.",
            "",
            "Steeling yourself against the wails of the ill that pierce your ears,",
            "you hurry on your task.  Maybe with %o you can",
            "heal them on your return, but not now.",
        ] },
        goal_next: { t: ["Once again, you %x the Isle of %n in the distance."] },
        gotit: { o: 2, t: [
            "As you pick up %o, you feel its healing begin to",
            "warm your soul.  You curse Zeus for taking it from its rightful owner,",
            "but at least you hope that %l can put it to good use once",
            "again.",
        ] },
        guardtalk_after: { l: [
            "\"Did you read that new treatise on the therapeutic use of leeches?\"",
            "\"Paint a red caduceus on your shield and monsters won't hit you.\"",
            "\"How are you feeling?  Perhaps a good bleeding will improve your spirits.\"",
            "\"Have you heard the absurd new theory that diseases are caused by microscopic organisms, and not ill humors?\"",
            "\"I see that you bring %o, now you can cure this plague!\"",
        ] },
        guardtalk_before: { l: [
            "\"Did you read that new treatise on the therapeutic use of leeches?\"",
            "\"Paint a red caduceus on your shield and monsters won't hit you.\"",
            "\"I passed handwriting so they are demoting me a rank.\"",
            "\"I've heard that even %l has not been able to cure Chiron.\"",
            "\"We think %n has used %nj alchemists, and %o, to unleash a new disease we call 'the cold' on Gehennom.\"",
        ] },
        hasamulet: { o: 2, t: [
            "\"Ah, you have recovered the Amulet, %p.  Well done!",
            "",
            "\"Now, you should know that you must travel through the Elemental Planes",
            "to the Astral, and there return the Amulet to %d.  Go forth and",
            "may our prayers be as a wind upon your back.\"",
        ] },
        killed_nemesis: { o: 2, t: [
            "The battered body of %n slumps to the ground and gasps",
            "out one last curse:",
            "",
            "    \"You have defeated me, %p, but I shall have my revenge.",
            "    How, I shall not say, but this curse shall be like a cancer",
            "    on you.\"",
            "",
            "With that %n dies.",
        ] },
        leader_first: { o: 2, t: [
            "Feebly, %l raises %lj head to look at you.",
            "",
            "\"It is good to see you again, %p.  I see the concern in your",
            "eyes, but do not worry for me.  I am not ready for Hades yet.  We have",
            "exhausted much of our healing powers holding off %n.",
            "I need your fresh strength to carry on our work.",
            "",
            "\"Come closer and let me lay hands on you, and determine if you have",
            "the skills necessary to accomplish this mission.\"",
        ] },
        leader_last: { o: 2, t: [
            "\"You have failed us, %p.  You are a quack!  A charlatan!",
            "",
            "\"Hades will be happy to hear that you are once again practicing your",
            "arts on the unsuspecting.\"",
        ] },
        leader_next: { t: [
            "\"Again you return to me, %p.  I sense that each trip back",
            "the pleurisy and maladies of our land begin to infect you.  Let us",
            "hope and pray to %d that you become ready for your task before",
            "you fall victim to the bad humors.\"",
        ] },
        leader_other: { t: [
            "\"Chiron has fallen, Hermes has fallen, what else must I tell you to",
            "impress upon you the importance of your mission!  I hope that you",
            "have come prepared this time.\"",
        ] },
        locate_first: { o: 2, t: [
            "You stand before the entrance to %i.  Strange",
            "scratching noises come from within the building.",
            "",
            "The swampy ground around you seems to stink with disease.",
        ] },
        locate_next: { t: ["Once again you stand at the entrance to %i."] },
        nemesis_first: { o: 2, t: [
            "\"They have made a mistake in sending you, %p.",
            "",
            "\"When I add your youth to mine, it will just make it easier for me",
            "to defeat %l.\"",
        ] },
        nemesis_next: { t: ["\"Unlike your patients, you seem to keep coming back, %p!\""] },
        nemesis_other: { t: ["\"Which would you like, %p?  Boils, pleurisy, convulsions?\""] },
        nemesis_wantsit: { t: [
            "\"I'll have %o back from you, %r.  You are",
            "not going to live to escape this place.\"",
        ] },
        nexttime: { t: [
            "After your last experience you expected to be here, but you certainly",
            "did not expect to see things so much worse.  This time you must succeed.",
        ] },
        offeredit: { o: 2, t: [
            "As soon as %l sees %o %lh summons %lj",
            "%gP.",
            "",
            "Gently, %l reaches out and touches %o.",
            "He instructs each of the assembled to do the same.  When everyone",
            "has finished %lh speaks to you.",
            "",
            "    \"Now that we have been replenished we can defeat this plague.  You must",
            "    take %o with you and replenish the worlds you have",
            "    been called upon to travel next.  I wish you could ride Chiron to the",
            "    end of your journey, but I need him to help me spread the cure.  Go",
            "    now and continue your journey.\"",
        ] },
        offeredit2: { o: 2, t: [
            "%l cautiously handles %o while watching you.",
            "",
            "\"You are its keeper now, and the time has come to resume your search",
            "for the Amulet.  %Z await your return through the",
            "magic portal which brought you here.\"",
        ] },
        othertime: { t: [
            "Again, you %x %H in the distance.",
            "",
            "The smell of death and disease permeates the air.  You do not have",
            "to be %Ra to know that %n is on the verge of victory.",
        ] },
        posthanks: { t: [
            "\"You have again returned to us, %p.  We have done well in your",
            "absence, yes?  How fare you upon your quest for the Amulet?\"",
        ] },
    },
    Kni: {
        assignquest: { o: 2, t: [
            "\"Ah, %p.  Thou art truly ready, as no %c before thee hath",
            "been.  Hear now Our words:",
            "",
            "\"As thou noticed as thou approached %H, a great battle hath",
            "been fought recently in these fields.  Know thou that Merlin himself",
            "came to aid Us here as We battled the foul %n.  In the midst of that",
            "battle, %n struck Merlin a great blow, felling him.  Then, as Our",
            "forces were pressed back, %n stole %o.",
            "",
            "\"We eventually turned the tide, but lost many %cP in doing so.",
            "Merlin was taken off by his apprentice, but hath not recovered.  We have",
            "been told that so long as %n possesseth %o,",
            "Merlin will not regain his health.",
            "",
            "\"We hereby charge thee with this most important of duties:",
            "",
            "\"Go forth from this place, to the fens, and there thou wilt find",
            "%i.  From there, thou must track down %n.  Destroy the",
            "beast, and return to Us %o.  Only then can",
            "We restore Merlin to health.\"",
        ] },
        badalign: { o: 2, t: [
            "\"Thou dishonourest Us, %p!  Thou hast strayed from the path of",
            "chivalry! Go from Our presence and do penance.  Only when thou art again",
            "pure mayst thou return hence.\"",
        ] },
        badlevel: { o: 2, t: [
            "\"Verily, %p, thou hast done well.  That thou hast survived thus",
            "far is a credit to thy valor, but thou art yet unprepared for",
            "the demands required as Our Champion.  %rA, no matter how",
            "pure, could never hope to defeat the foul %n.",
            "",
            "\"Journey forth from this place, and hone thy skills.  Return to",
            "Our presence when thou hast attained the noble title of %R.\"",
        ] },
        discourage: { l: [
            "\"A mere %r can never withstand me!\"",
            "\"I shall kill thee now, and feast!\"",
            "\"Puny %c.  What manner of death dost thou wish?\"",
            "\"First thee, %p, then I shall feast upon %l.\"",
            "\"Hah!  Thou hast failed, %r.  Now thou shalt die.\"",
            "\"Die, %c.  Thou art as nothing against my might.\"",
            "\"I shall suck the marrow from thy bones, %c.\"",
            "\"Let's see...  Baked?  No.  Fried?  Nay.  Broiled?  Yea verily, that is the way I like my %c for dinner.\"",
            "\"Thy strength waneth, %p.  The time of thy death draweth near.\"",
            "\"Call upon thy precious %d, %p.  It shall not avail thee.\"",
        ] },
        encourage: { l: [
            "\"Remember, %p, follow always the path of %d.\"",
            "\"Though %n is verily a mighty foe, We have confidence in thy victory.\"",
            "\"Beware, for %n hath surrounded %niself with hordes of foul creatures.\"",
            "\"Great treasure, 'tis said, is hoarded in the lair of %n.\"",
            "\"If thou possessest %o, %p, %ns magic shall therewith be thwarted.\"",
            "\"The gates of %i are guarded by forces unseen, %p. Go carefully.\"",
            "\"Return %o to Us quickly, %p.\"",
            "\"Destroy %n, %p, else %H shall surely fall.\"",
            "\"Call upon %d when thou art in need.\"",
            "\"To find %i, thou must keep thy heart pure.\"",
        ] },
        firsttime: { o: 2, t: [
            "You materialize in the shadows of %H.  Immediately, you notice",
            "that something is wrong.  The fields around the castle are trampled and",
            "withered, as if some great battle has been recently fought.",
            "",
            "Exploring further, you %x long gouges in the walls of %H.",
            "You know of only one creature that makes those kinds of marks...",
        ] },
        goal_first: { o: 2, t: [
            "As you exit the swamps, you %x before you a huge, gaping hole in the",
            "side of a hill.  From within, you smell the foul stench of carrion.",
            "",
            "The pools on either side of the entrance are fouled with blood, and",
            "pieces of rusted metal and broken weapons show above the surface.",
        ] },
        goal_next: { t: ["Again, you stand at the entrance to %ns lair."] },
        gotit: { o: 2, t: [
            "As you pick up %o, you feel its protective fields",
            "form around your body.  You also feel a faint stirring in your mind, as",
            "if you are in two places at once, and in the second, you are waking from",
            "a long sleep.",
        ] },
        guardtalk_after: { l: [
            "\"Hail, %p!  Verily, thou lookest well.\"",
            "\"So, %p, didst thou find %n in the fens near %i?\"",
            "\"Worthy %p, hast thou proven thy right purpose on the body of %n?\"",
            "\"Verily, %l could have no better champion, %p.\"",
            "\"Hast thou indeed recovered %o?\"",
        ] },
        guardtalk_before: { l: [
            "\"Hail, %p!  Verily, thou lookest well.\"",
            "\"There is word, %p, that %n hath been sighted in the fens near %i.\"",
            "\"Thou art our only hope now, %p.\"",
            "\"Verily, %l could have no better champion, %p.\"",
            "\"Many brave %cP died when %n attacked.\"",
        ] },
        hasamulet: { o: 2, t: [
            "\"Thou hast succeeded, We see, %p!  Now thou art commanded to take",
            "the Amulet to be sacrificed to %d in the Plane of the Astral.",
            "",
            "\"Merlin hath counseled Us that thou must travel always upwards through",
            "the Planes of the Elements, to achieve this goal.",
            "",
            "\"Go with %d, %p.\"",
        ] },
        killed_nemesis: { o: 2, t: [
            "As %n sinks to the ground, blood gushing from %nj open mouth, %nh",
            "defiantly curses you and %l:",
            "",
            "    \"Thou hast not won yet, %r.  By the gods, I shall return",
            "    and dog thy steps to the grave!\"",
            "",
            "%nJ tail flailing madly, %n tries to crawl towards you, but slumps",
            "to the ground and dies in a pool of %nj own blood.",
        ] },
        leader_first: { o: 2, t: [
            "\"Ah, %p.  We see thou hast received Our summons.",
            "We are in dire need of thy prowess.  But first, We must needs",
            "decide if thou art ready for this great undertaking.\"",
        ] },
        leader_last: { o: 2, t: [
            "\"Thou disgracest this noble court with thine impure presence.  We have been",
            "lenient with thee, but no more.  Thy name shall be spoken no more.  We",
            "hereby strip thee of thy title, thy lands, and thy standing as %ca.",
            "Begone from Our sight!\"",
        ] },
        leader_next: { t: ["\"Welcome again, %p.  We hope thou art ready now.\""] },
        leader_other: { t: ["\"Once again, thou standest before Us, %p.  Art thou ready now?\""] },
        locate_first: { o: 2, t: [
            "You stand at the foot of %i.  Atop, you can %x a shrine.",
            "Strange energies seem to be focused here, and the hair on the back of",
            "your neck stands on end.",
        ] },
        locate_next: { t: ["Again, you stand at the foot of %i."] },
        nemesis_first: { o: 2, t: [
            "\"Hah!  Another puny %c seeks death.  I shall dine well tonight,",
            "then tomorrow, %H shall fall!\"",
        ] },
        nemesis_next: { t: ["\"Again, thou challengest me, %r?  So be it.  Thou wilt die here.\""] },
        nemesis_other: { t: ["\"Thou art truly foolish, %r.  I shall dispatch thee anon.\""] },
        nemesis_wantsit: { t: [
            "\"So, thou darest touch MY property!  I shall have that bauble back,",
            "puny %r.  Thou wilt die in agony!\"",
        ] },
        nexttime: { t: ["Once again you stand in the shadows of %H."] },
        offeredit: { o: 2, t: [
            "As you approach %l, %lh beams at you and says:",
            "",
            "    \"Well done!  Thou art truly the Champion of %H.  We",
            "    have received word that Merlin is recovering, and shall soon",
            "    rejoin Us.",
            "",
            "    \"He hath instructed Us that thou art now to be the guardian of",
            "    %o.  He feeleth that thou mayst have need of",
            "    its powers in thine adventures.  It is Our wish that thou keepest",
            "    %o with thee as thou searchest for the fabled",
            "    Amulet of Yendor.\"",
        ] },
        offeredit2: { o: 2, t: [
            "\"Careful, %p!  %oC might break, and that would",
            "be a tragic loss.  Thou art its keeper now, and the time hath come",
            "to resume thy search for the Amulet.  %Z await thy",
            "return through the magic portal that brought thee here.\"",
        ] },
        othertime: { t: [
            "Again, you stand before %H.  You vaguely sense that this",
            "may be the last time you stand before %l.",
        ] },
        posthanks: { t: ["\"Well met, %p.  How goeth thy search for the Amulet of Yendor?\""] },
    },
    Mon: {
        assignquest: { o: 2, t: [
            "\"Yes, %p.  You are truly ready now.  Attend to me and I shall",
            "tell you of what has transpired:",
            "",
            "\"During one of the Great Meditations a short time ago, %n and",
            "a legion of elementals invaded %H.  Many %gP",
            "were killed, including the one bearing %o.",
            "",
            "Now, there are barely enough %gP left to keep the elementals",
            "at bay.",
            "",
            "\"We need you to find %i, then, from there,",
            "travel to %ns lair.  If you can manage to defeat %n and",
            "return %o here, we can then drive off the legions",
            "of elementals that slay our students.",
            "",
            "\"Go with %d as your guide, %p.\"",
        ] },
        badalign: { o: 2, t: [
            "\"This is terrible, %p.  You have deviated from the true path!",
            "You know that %d requires the most strident devotion of this",
            "order.  The %shood must stand for utmost piety.",
            "",
            "\"Go from here, atone for your sins against %d.  Return only when",
            "you have purified yourself.\"",
        ] },
        badlevel: { o: 2, t: [
            "\"Alas, %p, it is not yet to be.  A mere %r could never",
            "withstand the might of %n.  Go forth, again into the world, and",
            "return when you have attained the post of %R.\"",
        ] },
        discourage: { l: [
            "\"Submit to my will, %c, and I shall spare you.\"",
            "\"Your puny powers are no match for me, %c.\"",
            "\"I shall have you turned into a zombie for my pleasure!\"",
            "\"Despair now, %r.  %d cannot help you.\"",
            "\"I shall feast upon your soul for many days, %c.\"",
            "\"Your death will be slow and painful.  That I promise!\"",
            "\"You cannot defeat %n, you fool.  I shall kill you now.\"",
            "\"Your precious %lt will be my next victim.\"",
            "\"I feel your powers failing you, %r.  You shall die now.\"",
            "\"With %o, nothing can stand in my way.\"",
        ] },
        encourage: { l: [
            "\"You can prevail, if you rely on %d.\"",
            "\"Remember that %n has great magic at his command.\"",
            "\"Be pure, my %S.\"",
            "\"Beware, %i is surrounded by hordes of earth elementals.\"",
            "\"Remember your studies, and you will prevail!\"",
            "\"Acquire and wear %o if you can.  They will aid you against %n.\"",
            "\"Call upon %d when your need is greatest.  You will be answered.\"",
            "\"Remember to use the elementals' strength against them!\"",
            "\"Do not lose faith, %p.  If you do so, %n will grow stronger.\"",
            "\"Wear %o.  They will assist you in your efforts.\"",
        ] },
        firsttime: { o: 2, t: [
            "You find yourself standing in sight of %H.",
            "Something is obviously wrong here.  Strange shapes lumber around",
            "outside %H!",
            "",
            "You realize that %l needs your assistance!",
        ] },
        goal_first: { o: 2, t: [
            "The stench of brimstone is all about you, and the elementals close in",
            "from all sides!",
            "",
            "Ahead, there is a small clearing amidst the bubbling pits of lava...",
        ] },
        goal_next: { t: ["Again, you have invaded %ns domain."] },
        gotit: { o: 2, t: [
            "As you pick up %o, you feel the essence of",
            "%d fill your soul.  You know now why %n stole %oi from",
            "%H, for with %oi, %ca of %d could",
            "easily defeat his plans.",
            "",
            "You sense a message from %d.  Though not verbal, you",
            "get the impression that you must return to %l as soon",
            "as possible.",
        ] },
        guardtalk_after: { l: [
            "\"Greetings, honorable %r.  It is good to see you again.\"",
            "\"Ah, %p!  Our deepest gratitude for all of your help.\"",
            "\"Greetings, %s.  Perhaps you will take some time to meditate with us?\"",
            "\"With this test behind you, may %d bring you enlightenment.\"",
            "\"May %d be with you, %s.\"",
        ] },
        guardtalk_before: { l: [
            "\"Greetings, honorable %r.  It is good to see you.\"",
            "\"Ah, %p!  Surely you can help us in our hour of need.\"",
            "\"Greetings, %s.  %lC has great need of your help.\"",
            "\"Alas, it seems as if even %d has deserted us.\"",
            "\"May %d be with you, %s.\"",
        ] },
        hasamulet: { o: 2, t: [
            "\"You have prevailed, %p!  %d is surely with you.  Now,",
            "you must take the Amulet, and sacrifice it on %ds altar on",
            "the Astral Plane.  I suspect that I shall never see you again in this",
            "life, but I hope to at %ds feet.\"",
        ] },
        killed_nemesis: { o: 2, t: [
            "%nC gasps:",
            "",
            "    \"You have only defeated this mortal body.  Know this: my spirit",
            "    is strong.  I shall return and reclaim what is mine!\"",
            "",
            "With that, %n expires.",
        ] },
        leader_first: { o: 2, t: [
            "\"Ah, %p, my %S.  You have returned to us at last.",
            "A great blow has befallen our order; perhaps you can help us.",
            "First, however, I must determine if you are prepared for this",
            "great challenge.\"",
        ] },
        leader_last: { o: 2, t: [
            "\"You are a heretic, %p!  How can you, %ra, deviate so from the",
            "teachings of %d?  Begone from this temple.  You are no longer",
            "%sa to this order.  We will pray to %d for other assistance,",
            "as you have failed us utterly.\"",
        ] },
        leader_next: { t: ["\"Again, my %S, you stand before me.  Are you ready now to help us?\""] },
        leader_other: { t: ["\"Once more, %p, you stand within the sanctum.  Are you ready now?\""] },
        locate_first: { o: 2, t: [
            "You remember the descriptions of %i, given",
            "to you by %l.  It is ahead that you will find",
            "%n's trail.",
        ] },
        locate_next: { t: ["Again, you stand before %i."] },
        nemesis_first: { o: 2, t: [
            "\"Ah, so %l has sent another %g to retrieve",
            "%o.",
            "",
            "\"No, I see you are no %g.  Perhaps I shall have some fun today",
            "after all.  Prepare to die, %r!  You shall never regain",
            "%o.\"",
        ] },
        nemesis_next: { t: ["\"So, %r.  Again you challenge me.\""] },
        nemesis_other: { t: ["\"Die now, %r.  %d has no power here to aid you.\""] },
        nemesis_wantsit: { t: ["\"You shall die, %r, and I will have %o back.\""] },
        nexttime: { t: ["Once again, you stand before %H."] },
        offeredit: { o: 2, t: [
            "\"You have returned, %p.  And with %o, I see.",
            "Congratulations.",
            "",
            "\"I have been in meditation, and have received direction from",
            "a minion of %d.  %d commands that you retain",
            "%o.  With %oi, you must recover the Amulet",
            "of Yendor.",
            "",
            "\"Go forth, and let %d guide your steps.\"",
        ] },
        offeredit2: { o: 2, t: [
            "%lC studies %o for a moment,",
            "then returns his gaze to you.",
            "",
            "\"%oC must remain with you.  Use %oi",
            "as you resume your search for the Amulet.",
            "%Z await your return through the magic portal",
            "that brought you here.\"",
        ] },
        othertime: { t: [
            "Again you face %H.  Your intuition hints that this",
            "may be the final time you come here.",
        ] },
        posthanks: { t: ["\"Welcome back, %p.  How is your quest for the Amulet going?\""] },
    },
    Pri: {
        assignquest: { o: 2, t: [
            "\"Yes, %p.  You are truly ready now.  Attend to me and I shall",
            "tell you of what has transpired:",
            "",
            "\"At one of the Great Festivals a short time ago, %n and a legion",
            "of undead invaded %H.  Many %gP were killed, including",
            "the one carrying %o.",
            "",
            "\"As a final act of vengefulness, %n desecrated the altar here.",
            "Without it, we could not mount a counter-attack.  Now, there are",
            "barely enough %gP left to keep the undead at bay.",
            "",
            "\"We need you to find %i, then, from there, travel",
            "to %ns lair.  If you can manage to defeat %n and return",
            "%o here, we can then drive off the legions of",
            "undead that befoul the land.",
            "",
            "\"Go with %d as your guide, %p.\"",
        ] },
        badalign: { o: 2, t: [
            "\"This is terrible, %p.  You have deviated from the true path!",
            "You know that %d requires the most strident devotion of this",
            "order.  The %shood must stand for utmost piety.",
            "",
            "\"Go from here, atone for your sins against %d.  Return only when",
            "you have purified yourself.\"",
        ] },
        badlevel: { o: 2, t: [
            "\"Alas, %p, it is not yet to be.  A mere %r could never",
            "withstand the might of %n.  Go forth, again into the world, and return",
            "when you have attained the post of %R.\"",
        ] },
        discourage: { l: [
            "\"Submit to my will, %c, and I shall spare you.\"",
            "\"Your puny powers are no match for me, %c.\"",
            "\"I shall have you turned into a zombie for my pleasure!\"",
            "\"Despair now, %r.  %d cannot help you.\"",
            "\"I shall feast upon your soul for many days, %c.\"",
            "\"Your death will be slow and painful.  That I promise!\"",
            "\"You cannot defeat %n, you fool.  I shall kill you now.\"",
            "\"Your precious %lt will be my next victim.\"",
            "\"I feel your powers failing you, %r.  You shall die now.\"",
            "\"With %o, nothing can stand in my way.\"",
        ] },
        encourage: { l: [
            "\"You can prevail, if you rely on %d.\"",
            "\"Remember that %n has great magic at his command.\"",
            "\"Be pure, my %S.\"",
            "\"Beware, %i is surrounded by a great graveyard.\"",
            "\"You may be able to affect %n with magical cold.\"",
            "\"Acquire and wear %o if you can.  It will aid you against %n.\"",
            "\"Call upon %d when your need is greatest.  You will be answered.\"",
            "\"The undead legions are weakest during the daylight hours.\"",
            "\"Do not lose faith, %p.  If you do so, %n will grow stronger.\"",
            "\"Wear %o.  It will assist you against the undead.\"",
        ] },
        firsttime: { o: 2, t: [
            "You find yourself standing in sight of %H.  Something",
            "is obviously wrong here.  The doors to %H, which usually",
            "stand open, are closed.  Strange human shapes shamble around",
            "outside.",
            "",
            "You realize that %l needs your assistance!",
        ] },
        goal_first: { o: 2, t: [
            "The stench of brimstone is all about you, and the shrieks and moans",
            "of tortured souls assault your psyche.",
            "",
            "Ahead, there is a small clearing amidst the bubbling pits of lava...",
        ] },
        goal_next: { t: ["Again, you have invaded %ns domain."] },
        gotit: { o: 2, t: [
            "As you pick up %o, you feel the essence of",
            "%d fill your soul.  You know now why %n stole it from",
            "%H, for with it, %ca of %d could",
            "easily defeat his plans.",
            "",
            "You sense a message from %d.  Though not verbal, you",
            "get the impression that you must return to %l as soon",
            "as possible.",
        ] },
        guardtalk_after: { l: [
            "\"Greetings, %r.  It is good to see you again.\"",
            "\"Ah, %p!  Our deepest gratitude for all of your help.\"",
            "\"Welcome back, %s!  With %o, no undead can stand against us.\"",
            "\"Praise be to %d, for delivering us from %n.\"",
            "\"May %d be with you, %s.\"",
        ] },
        guardtalk_before: { l: [
            "\"Greetings, honored %r.  It is good to see you.\"",
            "\"Ah, %p!  Surely you can help us in our hour of need.\"",
            "\"Greetings, %s.  %lC has great need of your help.\"",
            "\"Alas, it seems as if even %d has deserted us.\"",
            "\"May %d be with you, %s.\"",
        ] },
        hasamulet: { o: 2, t: [
            "\"You have prevailed, %p!  %d is surely with you.  Now,",
            "you must take the amulet, and sacrifice it on %ds altar on",
            "the Astral Plane.  I suspect that I shall never see you again in this",
            "life, but I hope to at %ds feet.\"",
        ] },
        killed_nemesis: { o: 2, t: [
            "You feel a wrenching shift in the ether as %ns body dissolves",
            "into a cloud of noxious gas.",
            "",
            "Suddenly, a voice booms out:",
            "",
            "    \"Thou hast defeated the least of my minions, %r.",
            "    Know now that Moloch is aware of thy presence.",
            "    As for thee, %n, I shall deal with thy failure",
            "    at my leisure.\"",
            "",
            "You then hear the voice of %n, screaming in terror...",
        ] },
        leader_first: { o: 2, t: [
            "\"Ah, %p, my %S.  You have returned to us at last.",
            "A great blow has befallen our order; perhaps you can help us.",
            "First, however, I must determine if you are prepared for this",
            "great challenge.\"",
        ] },
        leader_last: { o: 2, t: [
            "\"You are a heretic, %p!  How can you, %ra, deviate so from the",
            "teachings of %d?  Begone from this temple.  You are no longer",
            "%sa to this order.  We will pray to %d for other assistance,",
            "as you have failed us utterly.\"",
        ] },
        leader_next: { t: ["\"Again, my %S, you stand before me.  Are you ready now to help us?\""] },
        leader_other: { t: ["\"Once more, %p, you stand within the sanctum.  Are you ready now?\""] },
        locate_first: { o: 2, t: [
            "You stand facing a large graveyard.  The sky above is filled with clouds",
            "that seem to get thicker closer to the center.  You sense the presence of",
            "undead in larger numbers than you have ever encountered before.",
            "",
            "You remember the descriptions of %i, given to you by",
            "%l.  It is ahead that you will find %ns trail.",
        ] },
        locate_next: { t: ["Again, you stand before %i."] },
        nemesis_first: { o: 2, t: [
            "\"Ah, so %l has sent another %gC to retrieve",
            "%o.",
            "",
            "\"No, I see you are no %gC.  Perhaps I shall have some fun today",
            "after all.  Prepare to die, %r!  You shall never regain",
            "%o.\"",
        ] },
        nemesis_next: { t: ["\"So, %r.  Again you challenge me.\""] },
        nemesis_other: { t: ["\"Die now, %r.  %d has no power here to aid you.\""] },
        nemesis_wantsit: { t: ["\"You shall die, %r, and I will have %o back.\""] },
        nexttime: { t: ["Once again, you stand before %H."] },
        offeredit: { o: 2, t: [
            "\"You have returned, %p.  And with %o, I see.",
            "Congratulations.",
            "",
            "\"I have been in meditation, and have received direction from",
            "a minion of %d.  %d commands that you retain",
            "%o.  With it, you must recover the Amulet",
            "of Yendor.",
            "",
            "\"Go forth, and let %d guide your steps.\"",
        ] },
        offeredit2: { o: 2, t: [
            "%lC reiterates that %o is yours now.",
            "",
            "\"The time has come to resume your search for the Amulet.",
            "%Z await your return through the magic portal",
            "that brought you here.\"",
        ] },
        othertime: { t: [
            "Again you face %H.  Your intuition hints that this may be",
            "the final time you come here.",
        ] },
        posthanks: { t: ["\"Welcome back, %p.  How is your quest for the Amulet going?\""] },
    },
    Ran: {
        assignquest: { o: 2, t: [
            "\"You are indeed ready, %p.  I shall tell you what has transpired,",
            "and why we so desperately need your help:",
            "",
            "\"A short time ago, the mountain centaurs to the east invaded",
            "and enslaved the plains centaurs in this area.  The local",
            "leader is now only a figurehead, and serves %n.",
            "",
            "\"During our last gathering of worship here, we were beset by hordes of",
            "hostile centaurs, as you witnessed.  In the first onslaught a group,",
            "headed by %n %niself, managed to breach the grove and steal",
            "%o.",
            "",
            "\"Since then, we have been besieged.  We do not know how much longer",
            "we will be able to maintain our magical barriers.",
            "",
            "\"If we are to survive, you, %p, must infiltrate",
            "%i.  There, you will find a pathway down, to the",
            "underground cavern of %n.  He has always coveted",
            "%o, and will surely keep it.",
            "",
            "\"Recover %o for us, %p!  Only then will %d be safe.\"",
        ] },
        badalign: { o: 2, t: [
            "\"You have strayed, %p!  You know that %d requires that",
            "we maintain a pure devotion to things %a!",
            "",
            "\"You must go from us.  Return when you have purified yourself.\"",
        ] },
        badlevel: { o: 2, t: [
            "\"%p, you are yet too inexperienced to withstand the demands of that",
            "which we need you to do.  %RA might just be able to do this thing.",
            "",
            "\"Return to us when you have learned more, my %S.\"",
        ] },
        discourage: { l: [
            "\"Your %d is nothing, %c.  You are mine now!\"",
            "\"Run away little %c!  You can never hope to defeat %n!\"",
            "\"My servants will rip you to shreds!\"",
            "\"I shall display your head as a trophy.  What do you think about that wall?\"",
            "\"I shall break your %ls grove, and destroy all the %gP!\"",
            "\"%d has abandoned you, %c.  You are doomed.\"",
            "\"%rA?  %lC sends a mere %r against me?  Hah!\"",
            "\"%lC has failed, %c.  %oC will never leave here.\"",
            "\"You really think you can defeat me, eh %c?  You are wrong!\"",
            "\"You weaken, %c.  I shall kill you now.\"",
        ] },
        encourage: { l: [
            "\"It is rumored that the Forest and Mountain Centaurs have resolved their ancient feud and now band together against us.\"",
            "\"%nC is strong, and very smart.\"",
            "\"Use %o, when you find it.  It will help you survive to reach us.\"",
            "\"Remember, let %d be your guide.\"",
            "\"Call upon %d when you face %n. The very act of doing so will infuriate him, and give you advantage.\"",
            "\"%n and his kind have always hated us.\"",
            "\"We cannot hold the grove much longer, %p.  Hurry!\"",
            "\"To infiltrate %i, you must be very stealthy.\"",
            "\"Remember that %n is a braggart.  Trust not what he says.\"",
            "\"You can triumph, %p, if you trust in %d.\"",
        ] },
        firsttime: { o: 2, t: [
            "You arrive in familiar surroundings.  In the distance, you %x the",
            "ancient forest grove, the place of worship to %d.",
            "",
            "Something is wrong, though.  Surrounding the grove are centaurs!",
            "And they've noticed you!",
        ] },
        goal_first: { o: 2, t: [
            "You descend into a weird place, in which roughly cut cave-like walls",
            "join with smooth, finished ones, as if someone was in the midst of",
            "finishing off the construction of a subterranean complex.",
            "",
            "Off in the distance, you hear a sound like the clattering of many",
            "hooves on rock.",
        ] },
        goal_next: { t: ["Once again, you enter the distorted castle of %n."] },
        gotit: { o: 2, t: [
            "As you pick up %o, it seems to glow, and a warmth",
            "fills you completely.  You realize that its power is what has protected",
            "your %sp against their enemies for so long.",
            "",
            "You must now return it to %l without delay -- their lives depend",
            "on your speed.",
        ] },
        guardtalk_after: { l: [
            "\"%pC!  I have not seen you in many moons.  How do you fare?\"",
            "\"Birdsong has returned to the grove, surely this means you have defeated %n.\"",
            "\"%lC seems to have regained some of his strength.\"",
            "\"So, tell us how you entered %i, in case some new evil arises there.\"",
            "\"Is that truly %o that I see you carrying?\"",
        ] },
        guardtalk_before: { l: [
            "\"%pC!  I have not seen you in many moons.  How do you fare?\"",
            "\"%nC continues to threaten the grove.  But we hold fast.\"",
            "\"%lC is growing weak.  The magic required to defend the grove drains us.\"",
            "\"Remember %i is hard to enter.  Beware the distraction of leatherwings.\"",
            "\"We must regain %o.  Without it we will be overrun.\"",
        ] },
        hasamulet: { o: 2, t: [
            "\"You have it!  You have recovered the Amulet of Yendor!",
            "Now attend to me, %p, and I will tell you what must be done:",
            "",
            "\"The Amulet has within it magic, the capability to transport you to",
            "the Astral Plane, where the primary circle of %d resides.",
            "",
            "\"To activate this magic, you must travel upwards as far as you can.",
            "When you reach the temple, sacrifice the Amulet to %d.",
            "",
            "\"Thus will you fulfill your destiny.\"",
        ] },
        killed_nemesis: { o: 2, t: [
            "%nC collapses to the ground, cursing you and %l, then says:",
            "",
            "    \"You have defeated me, %r!  But I curse you one final time, with",
            "    my dying breath!  You shall die before you leave my castle!\"",
        ] },
        leader_first: { o: 2, t: [
            "\"%pC!  You have returned!  Thank %d.",
            "",
            "\"We have great need of you.  But first, I must see if you have the",
            "required abilities to take on this responsibility.\"",
        ] },
        leader_last: { o: 2, t: [
            "\"%pC!  You have doomed us all.  You fairly radiate %L influences",
            "and weaken the power we have raised in this grove as a result!",
            "",
            "\"Begone!  We renounce your %shood with us!  You are an outcast now!\"",
        ] },
        leader_next: { t: ["\"Once again, %p, you stand in our midst.  Are you ready now?\""] },
        leader_other: { t: ["\"Ah, you are here again, %p.  Allow me to determine your readiness...\""] },
        locate_first: { o: 2, t: [
            "This must be %i.",
            "",
            "You are in a cave built of many different rooms, all interconnected",
            "by tunnels.  Your quest is to find and shoot the evil wumpus that",
            "resides elsewhere in the cave without running into any bottomless",
            "pits or using up your limited supply of arrows.  Good luck.",
            "",
            "You are in room 9 of the cave.  There are tunnels to rooms",
            "5, 8, and 10.",
            "*rustle* *rustle* (must be bats nearby.)",
            "*sniff* (I can smell the evil wumpus nearby!)",
        ] },
        locate_next: { o: 2, t: [
            "Once again, you descend into %i.",
            "",
            "*whoosh* (I feel a draft from some pits.)",
            "*rustle* *rustle* (must be bats nearby.)",
        ] },
        nemesis_first: { o: 2, t: [
            "\"So, %c.  %lC has sent you to recover %o.",
            "",
            "\"Well, I shall keep that bauble.  It pleases me.  You, %c, shall die.\"",
        ] },
        nemesis_next: { t: ["\"Back again, eh?  Well, a mere %r is no threat to me!  Die, %c!\""] },
        nemesis_other: { t: ["\"You haven't learned your lesson, %c.  You can't kill me!  You shall die now.\""] },
        nemesis_wantsit: { t: [
            "\"I shall have %o from you, %r.  Then I shall",
            "kill you.\"",
        ] },
        nexttime: { t: ["Once again, you stand before %H."] },
        offeredit: { o: 2, t: [
            "\"%pC!  You have succeeded!  I feared it was not possible!",
            "",
            "\"You have returned with %o!",
            "",
            "\"I fear, now, that the Centaurs will regroup and plot yet another raid.",
            "This will take some time, but if you can recover the Amulet of Yendor",
            "for %d before that happens, we will be eternally safe.",
            "",
            "\"Take %o with you.  It will aid in your quest for",
            "the Amulet.\"",
        ] },
        offeredit2: { o: 2, t: [
            "%l flexes %o reverently.",
            "",
            "\"With this wondrous bow, one need never run out of arrows.",
            "You are its keeper now, and the time has come to resume your",
            "search for the Amulet.  %Z await your return",
            "through the magic portal that brought you here.\"",
        ] },
        othertime: { t: [
            "You have the oddest feeling that this may be the last time you",
            "are to enter %H.",
        ] },
        posthanks: { t: [
            "\"Welcome, %p.  How have you fared on your quest for the Amulet",
            "of Yendor?\"",
        ] },
    },
    Rog: {
        assignquest: { o: 2, t: [
            "\"Will everyone not going to retrieve %o from that",
            "jerk, %n, take one step backwards.  Good choice,",
            "%p, because I was going to send you anyway.  My other %gp",
            "are too valuable to me.",
            "",
            "\"Here's the deal.  I want %o, %n",
            "has %o.  You are going to get %o",
            "and bring it back to me.  So simple an assignment even you can understand",
            "it.\"",
        ] },
        badalign: { o: 2, t: [
            "\"Maybe I should chain you to my perch here for a while.  Perhaps watching",
            "real %a men at work will bring some sense back to you.  I don't",
            "think I could stand the sight of you for that long though.  Come back",
            "when you can be trusted to act properly.\"",
        ] },
        badlevel: { o: 2, t: [
            "\"In the time that you've been gone you've only been able to master the",
            "arts of %ra?  I've trained ten times again as many %Rp",
            "in that time.  Maybe I should send one of them, no?  Where would that",
            "leave you, %p?  Oh yeah, I remember, I was going to kill you!\"",
        ] },
        discourage: { l: [
            "\"May I suggest a compromise.  Are you interested in gold or gems?\"",
            "\"Please don't force me to kill you.\"",
            "\"Grim times are upon us all.  Will you not see reason?\"",
            "\"I knew %l, and you're no %lt, thankfully.\"",
            "\"It is a shame that we are not meeting under more pleasant circumstances.\"",
            "\"I was once like you are now, %p.  Believe in me -- our way is better.\"",
            "\"Stay with me, and I will make you %os guardian.\"",
            "\"When you return, with or without %o, %l will have you killed.\"",
            "\"Do not be fooled; I am prepared to kill to defend %o.\"",
            "\"I can reunite you with the Twain.  Oh, the stories you can swap.\"",
        ] },
        encourage: { l: [
            "\"You don't seem to understand, %o isn't here so neither should you be!\"",
            "\"May %d curse you with lead fingers.  Get going!\"",
            "\"We don't have all year.  GET GOING!\"",
            "\"How would you like a scar necklace?  I'm just the jeweler to do it!\"",
            "\"Lazy S.O.B.  Maybe I should call up someone else...\"",
            "\"Maybe I should open your skull and see if my instructions are inside?\"",
            "\"This is not a task you can complete in the afterlife, you know.\"",
            "\"Inside every living person is a dead person trying to get out, and I have your key!\"",
            "\"We're almost out of hell-hound chow, so why don't you just get moving!\"",
            "\"You know, %o isn't going to come when you whistle.  You must get it yourself.\"",
        ] },
        firsttime: { o: 2, t: [
            "Unexpectedly, you find yourself back in Ransmannsby, where you trained to",
            "be a thief.  Quickly you make the guild sign, hoping that you AND word",
            "of your arrival reach %ls den.",
        ] },
        goal_first: { o: 2, t: [
            "You feel a great swelling up of courage, sensing the presence of",
            "%o.  Or is it fear?",
        ] },
        goal_next: { t: ["The hairs on the back of your neck whisper -- it's fear."] },
        gotit: { o: 2, t: [
            "As you pick up %o, the hairs on the back of your",
            "neck fall out.  At once you realize why %n was",
            "willing to die to keep it out of %ls hands.  Somehow",
            "you know that you must do likewise.",
        ] },
        guardtalk_after: { l: [
            "\"I was sure wrong about Lady Tyvefelle's house; I barely got away with my life and lost my lock pick in the process.\"",
            "\"You're back?  Even the Twain don't come back anymore.\"",
            "\"Can you spare an old cutpurse a zorkmid for some grog?\"",
            "\"Fritz tried to join the other side, and now he's hell-hound chow.\"",
            "\"Be careful what you steal, I hear the boss has perfected turning rocks into worthless pieces of glass.\"",
        ] },
        guardtalk_before: { l: [
            "\"I hear that Lady Tyvefelle's household is lightly guarded.\"",
            "\"You're back?  Even the Twain don't come back anymore.\"",
            "\"Can you spare an old cutpurse a zorkmid for some grog?\"",
            "\"Fritz tried to join the other side, and now he's hell-hound chow.\"",
            "\"Be careful what you steal, I hear the boss has perfected turning rocks into worthless pieces of glass.\"",
        ] },
        hasamulet: { o: 2, t: [
            "\"I see that with your abilities, and my brains, we could rule this world.",
            "",
            "\"All that we would need to be all-powerful is for you to take that little",
            "trinket you've got there up to the Astral Plane.  From there, %d will",
            "show you what to do with it.  Once that's done, we will be invincible!\"",
        ] },
        killed_nemesis: { o: 2, t: [
            "\"I know what you are thinking, %p.  It is not too late for you",
            "to use %o wisely.  For the sake of your guild",
            "%sp, do what is right.\"",
            "",
            "You sit and wait for death to come for %n, and then you",
            "brace yourself for your next meeting with %l!",
        ] },
        leader_first: { o: 2, t: [
            "\"Well, look who it is boys -- %p has come home.  You seem to have",
            "fallen behind in your dues.  I should kill you as an example to these",
            "other worthless cutpurses, but I have a better plan.  If you are ready",
            "maybe you could work off your back dues by performing a little job for",
            "me.  Let us just see if you are ready...\"",
        ] },
        leader_last: { o: 2, t: [
            "\"Well %gp, it looks like our friend has forgotten who is the boss",
            "around here.  Our friend seems to think that %rp have been put in",
            "charge.  Wrong.  DEAD WRONG!\"",
            "",
            "Your sudden shift in surroundings prevents you from hearing the end",
            "of %ls curse.",
        ] },
        leader_next: { o: 2, t: [
            "\"Well, I didn't expect to see you back.  It shows that you are either stupid,",
            "or you are finally ready to accept my offer.  Let us hope for your sake it",
            "isn't stupidity that brings you back.\"",
        ] },
        leader_other: { t: [
            "\"Did you perhaps mistake me for some other %lt?  You must",
            "think me as stupid as your behavior.  I warn you not to try my patience.\"",
        ] },
        locate_first: { t: ["Those damn little hairs tell you that you are nearer to %o."] },
        locate_next: { t: ["Not wanting to face %l without having stolen %o, you continue."] },
        nemesis_first: { t: ["\"Ah!  You must be %ls ... er, `hero'.  A pleasure to meet you.\""] },
        nemesis_next: { t: ["\"We meet again.  Please reconsider your actions.\""] },
        nemesis_other: { o: 2, t: [
            "\"Surely, %p, you have learned that you cannot trust any bargains",
            "that %l has made.  I can show you how to continue on",
            "your quest without having to run into him again.\"",
        ] },
        nemesis_wantsit: { o: 2, t: [
            "\"Please, think for a moment about what you are doing.  Do you truly",
            "believe that %d would want %l to have",
            "%o?\"",
        ] },
        nexttime: { t: [
            "Once again, you find yourself back in Ransmannsby.  Fond memories are",
            "replaced by fear, knowing that %l is waiting for you.",
        ] },
        offeredit: { o: 2, t: [
            "\"Well, I'll be damned.  You got it.  I am proud of you, a fine %r",
            "you've turned out to be.",
            "",
            "\"While you were gone I got to thinking, you and %o",
            "together could bring me more treasure than either of you apart, so why don't",
            "you take it with you.  All I ask is a cut of whatever loot you come by.",
            "That is a better deal than I offered %n.",
            "",
            "\"But, you see what happened to %n when he refused.",
            "Don't make me find another to send after you this time.\"",
        ] },
        offeredit2: { o: 2, t: [
            "%lC seems tempted to swap %o for",
            "the mundane one you detect in his pocket, but noticing your alertness,",
            "evidently chickens out.",
            "",
            "\"Go filch the Amulet before someone else beats you to it.",
            "%Z are back the way you came, through the magic portal.\"",
        ] },
        othertime: { t: [
            "You rub your hands through your hair, hoping that the little ones on",
            "the back of your neck stay down, and prepare yourself for your meeting",
            "with %l.",
        ] },
        posthanks: { o: 2, t: [
            "\"Quite the little thief, aren't we, %p.  Can I interest you in a",
            "swap for %o?  Look around, anything in the keep",
            "is yours for the asking.\"",
        ] },
    },
    Sam: {
        assignquest: { o: 2, t: [
            "\"Domo %p-san, indeed you are ready.  I can now tell you what",
            "it is that I require of you.",
            "",
            "\"The daimyo, %n, has betrayed us.  He has stolen from us",
            "%o and taken it to his donjon deep within",
            "%i.",
            "",
            "\"If I cannot show the emperor %o when he comes",
            "for the festival he will know that I have failed in my duty, and",
            "request that I commit seppuku.",
            "",
            "\"You must gain entrance to %i and retrieve the",
            "emperor's property.  Be quick!  The emperor will be here for the",
            "cha-no-you in 5 sticks.",
            "",
            "\"Wakarimasu ka?\"",
        ] },
        badalign: { o: 2, t: [
            "\"%p-san, you would do better to join the kyokaku.",
            "",
            "\"You have skills, but until you can call upon the bushido to know when and",
            "how to use them you are not samurai.  When you can think %a and",
            "act %a then return.\"",
        ] },
        badlevel: { o: 2, t: [
            "\"%p-san, you have learned well and honored your family.",
            "I require the skills of %Ra in order to defeat %n.",
            "Go and seek out teachers.  Learn what they have learned.  When you",
            "are ready, return to me.\"",
        ] },
        discourage: { l: [
            "\"Ahh, I finally meet the daimyo of the kyokaku!\"",
            "\"There is no honor for me in your death.\"",
            "\"You know that I cannot resash my swords until they have killed.\"",
            "\"Your presence only compounds the dishonor of %l in not coming %liself.\"",
            "\"I will make tea with your hair and serve it to %l.\"",
            "\"Your fear shows in your eyes, coward!\"",
            "\"I have not heard of you, %p-san; has your life been that unworthy?\"",
            "\"If you will not obey me, you will die.\"",
            "\"Kneel now and make the two cuts of honor.  I will tell your %sp of your honorable death.\"",
            "\"Your master was a poor teacher.  You will pay for his mistakes in your teaching.\"",
        ] },
        encourage: { l: [
            "\"To defeat %n you must overcome the seven emotions: hate, adoration, joy, anxiety, anger, grief, and fear.\"",
            "\"Remember your honor is my honor, you perform in my name.\"",
            "\"I will go to the temple and burn incense for your safe return.\"",
            "\"Sayonara.\"",
            "\"There can be honor in defeat, but no gain.\"",
            "\"Your kami must be strong in order to succeed.\"",
            "\"You are indeed a worthy %R, but now you must be a worthy samurai.\"",
            "\"If you fail, %n will be like a tai-fun on the land.\"",
            "\"If you are truly %a, %d will listen.\"",
            "\"Sharpen your swords and your wits for the task before you.\"",
        ] },
        firsttime: { o: 2, t: [
            "Even before your senses adjust, you recognize the kami of",
            "%H.",
            "",
            "You %x the standard of your teki, %n, flying above",
            "the town.  How could such a thing have happened?  Why are ninja",
            "wandering freely; where are the samurai of your daimyo, %l?",
            "",
            "You quickly say a prayer to Izanagi and Izanami and walk towards",
            "town.",
        ] },
        goal_alt: { t: ["As you arrive once again at the home of %n."] },
        goal_first: { o: 2, t: [
            "In your mind, you hear the taunts of %n.",
            "",
            "You become like the rice plant and bend to the ground, offering a",
            "prayer to %d.  But when the wind has passed, you stand",
            "proudly again.  Putting your kami in the hands of fate, you advance.",
        ] },
        goal_next: { t: [
            "As you arrive once again at the home of %n, your thoughts",
            "turn only to %o.",
        ] },
        gotit: { o: 2, t: [
            "As you pick up %o, you feel the strength of its karma.",
            "You realize at once why so many good samurai had to die to defend it.",
            "You are humbled knowing that you hold one of the artifacts of the",
            "sun goddess.",
        ] },
        guardtalk_after: { l: [
            "\"Come, join us in celebrating with some sake.\"",
            "\"Ikaga desu ka?\"",
            "\"You have brought our clan and %l much honor.\"",
            "\"Please %r, sit for a while and tell us how you overcame the Ninja.\"",
            "\"%lC still lives!  You have saved us from becoming ronin.\"",
        ] },
        guardtalk_before: { l: [
            "\"To succeed, you must walk like a butterfly on the wind.\"",
            "\"Ikaga desu ka?\"",
            "\"I fear for The Land of The Gods.\"",
            "\"%nC has hired the Ninja -- be careful.\"",
            "\"If %o is not returned, we will all be ronin.\"",
        ] },
        hasamulet: { o: 2, t: [
            "\"Ah, %p-sama.  You have wasted your efforts returning home.",
            "Now that you are in possession of the Amulet, you are honor-bound to",
            "finish the quest you have undertaken.  There will be plenty of time",
            "for saki and stories when you have finished.",
            "",
            "\"Go now, and may our prayers be a wind at your back.\"",
        ] },
        killed_nemesis: { o: 2, t: [
            "Your healing skills tell you that %ns wounds are mortal.",
            "",
            "You know that the bushido tells you to finish him and let his kami",
            "die with honor, but the thought of so many samurai dead due to this",
            "man's dishonor prevents you from giving the final blow.",
            "",
            "You order that his unwashed head be given to the crows and his body",
            "thrown into the sea.",
        ] },
        leader_first: { o: 2, t: [
            "\"Ah, %p-san, it is good to see you again.  I need someone who can",
            "lead my samurai against %n.  If you are ready, you will be",
            "that person.\"",
        ] },
        leader_last: { o: 2, t: [
            "\"You are no longer my samurai, %p.",
            "",
            "\"Hara-kiri is denied.  You are ordered to shave your head and then to",
            "become a monk.  Your fief and family are forfeit.  Wakarimasu ka?\"",
        ] },
        leader_next: { t: [
            "\"Once again, %p-san, you kneel before me.  Are you yet capable of",
            "being my vassal?\"",
        ] },
        leader_other: { o: 2, t: [
            "\"You begin to test my matsu, %p-san.",
            "If you cannot determine what I want in a samurai, how can I rely on you",
            "to figure out what I need from a samurai?\"",
        ] },
        locate_first: { t: [
            "You instinctively reach for your swords.  You do not recognize the",
            "lay of this land, but you know that your teki are everywhere.",
        ] },
        locate_next: { t: [
            "Thankful that your %sp at %H cannot see",
            "your fear, you prepare again to advance.",
        ] },
        nemesis_first: { t: [
            "\"Ah, so it is to be you, %p-san.  I offer you seppuku.",
            "I will be your second if you wish.\"",
        ] },
        nemesis_next: { t: [
            "\"I have offered you the honorable exit.  Now I will have your",
            "head to send unwashed to %l.\"",
        ] },
        nemesis_other: { t: ["\"After I have dispatched you, I will curse your kami.\""] },
        nemesis_wantsit: { t: [
            "\"You have fought my samurai; surely you must know that you",
            "will not be able to take %o back to",
            "%H.\"",
        ] },
        nexttime: { t: ["Once again, you are back at %H."] },
        offeredit: { o: 2, t: [
            "As you bow before %l, he welcomes you:",
            "",
            "    \"You have brought your family great honor, %p-sama.",
            "",
            "    \"While you have been gone the emperor's advisors have discovered in",
            "    the ancient texts that the karma of the samurai who seeks to recover",
            "    the Amulet and the karma of %o are joined",
            "    as the seasons join to make a year.",
            "",
            "    \"Because you have shown such fidelity, the emperor requests",
            "    that you take leave of other obligations and continue on the",
            "    road that fate has set your feet upon.  I would consider it",
            "    an honor if you would allow me to watch your household until",
            "    you return with the Amulet.\"",
            "",
            "With that, %l bows, and places his sword atop",
            "%o.",
        ] },
        offeredit2: { o: 2, t: [
            "%l holds %o tightly for a moment, then returns",
            "his gaze to you.",
            "",
            "\"The time is ripe to recover the Amulet.  Return to %Z",
            "through the magic portal that transported you here so that you may",
            "achieve the destiny which awaits you.\"",
        ] },
        othertime: { o: 2, t: [
            "You are back at %H.",
            "",
            "Instantly you sense a subtle change in your karma.  You seem to know that",
            "if you do not succeed in your quest, %n will have destroyed",
            "the kami of %H before you return again.",
        ] },
        posthanks: { t: ["%lC bows.  \"%p-sama, tell us of your search for the Amulet.\""] },
    },
    Tou: {
        assignquest: { o: 2, t: [
            "\"Yes, you've become a great %c since I last saw you.",
            "",
            "\"Sadly, things haven't been going so well here in %H.  A new",
            "%nt was appointed, and he hosted a dinner to meet other civic",
            "leaders.  At the door, one of his henchmen offered to look after my wallet.",
            "",
            "\"I know what you're thinking:  'How kind!'  But it turns out that even in the",
            "Thieves' Guild, there are people you can't trust.  My wallet contained -- you",
            "know the Royal Mint has been trialing credit cards, so we won't have to carry",
            "bags of gold around?  Most of the prototypes haven't worked, and are only",
            "good for picking locks.  This one, %o, is",
            "one of a kind.  As the highest spending and most often mugged resident of",
            "%H, it was entrusted to me.  But when I got my wallet back,",
            "the Card was missing.  I appealed to the Patrician, and he said the matter",
            "fell under the doctrine of _detectores custodes_.",
            "",
            "\"We believe %n has the Card, and that he's holed himself",
            "up in %i.  With the power of",
            "%o, the Thieves are bolder than ever.",
            "Citizens are frightened, and tourism is down.  We need somebody to find",
            "their way into %i and recover the Card before there",
            "are no %cp left!",
            "",
            "\"So, %p, are you ready for a little Detour?\"",
        ] },
        badalign: { o: 2, t: [
            "\"Oh, %p, you haven't stayed true to the %a path.  You know",
            "%d doesn't like it when you stray.  You can't possibly go after",
            "%n like this!",
            "",
            "\"Get back to the Dungeon.  Work on yourself.  Come back when you're truly",
            "%a, and we'll talk.\"",
        ] },
        badlevel: { o: 2, t: [
            "\"%pC, you're still only %ra.  I don't think you're",
            "prepared to take on %n yet.",
            "",
            "\"Carry on with your Tour.  Explore.  Take photos.  Learn things.  Come back",
            "when you're a %R, and you might stand a chance.",
            "%nC will still be here when you're ready for him.\"",
        ] },
        discourage: { l: [
            "\"I beat %l real bad and I'll beat you even worse, %p.\"",
            "\"Not even %d can help you here.\"",
            "\"Beg for mercy, and maybe I'll consider thinking about going easy on you.\"",
            "\"You coulda made a good Thief if you weren't so damn %a.\"",
            "\"Write your postcards, %p.  Your Tour ends here.\"",
            "\"Couldn't %l send me a better %c to beat up?\"",
            "\"With %o, I'm gonna run up a bill that'll bankrupt %H.\"",
            "\"Nobody defeats %n.  NOBODY!\"",
            "\"Poor, naive %l.  Did he send you to ask me nicely to give %o back?\"",
            "\"How do you spell %p?  I want to make sure your grave is spelled right.\"",
        ] },
        encourage: { l: [
            "\"Who'd have thought %n would be such a criminal!\"",
            "\"Look out for the traps on the way to %i.  Some date back to the Mage Wars!\"",
            "\"Get %o back, and hopefully I can cancel %ns transactions.\"",
            "\"If you're stuck, try praying to %d. %dH's whimsical, but %dh sometimes helps %cp out.\"",
            "\"You have to defeat %n, or %nh'll follow you back here!\"",
            "\"If you can grab %o from %n, it might help you beat %ni.\"",
            "\"Hurry, %p!  We're all depending on you.\"",
            "\"I know you won't let me down, %p!\"",
            "\"Stay %a.  Remember, %cp don't take sides, we take photos.\"",
            "\"If anybody gives you trouble, remember: a smile can go a long way.\"",
        ] },
        firsttime: { o: 2, t: [
            "You come round to find yourself looking at the familiar sights of",
            "%H.  You breathe a sigh of relief, taking in the polluted air.",
            "",
            "But this isn't %H as you remember it.  The streets are... quiet?",
            "Doors close, curtains twitch, and a few residents scurry about nervously, but",
            "you can't hear the hawkers selling their ropy meat pies, or the cargo barges",
            "bulldozing their way along the river.  A whiff of rotten cabbages suggests",
            "that the fields outside the city aren't being tended properly.",
            "",
            "Something isn't right.  Hopefully, it's all some sort of misunderstanding.",
            "%lC will sort it out, when you find him.",
        ] },
        goal_alt: { t: [
            "You're back at %ns lair.",
        ] },
        goal_first: { t: [
            "You feel the presence of %o nearby.",
        ] },
        goal_next: { t: [
            "You'll find %o this time, for sure!",
        ] },
        gotit: { o: 2, t: [
            "You feel a rich contentment as you pick up %o.",
            "That'll do nicely!  You'd better return it to %l as soon as possible.",
        ] },
        guardtalk_after: { l: [
            "\"Gehennom on 5 zorkmids a day -- more like 500 a day if you ask me.\"",
            "\"Do you know where I could find some nice postcards of The Gnomish Mines?\"",
            "\"Have you tried the weird toilets?\"",
            "\"If you stick around, I'll show you the pictures from my latest trip.\"",
            "\"Did you bring me back any souvenirs?\"",
        ] },
        guardtalk_before: { l: [
            "\"Gehennom on 5 zorkmids a day -- more like 500 a day if you ask me.\"",
            "\"Do you know where I could find some nice postcards of The Gnomish Mines?\"",
            "\"Have you tried the weird toilets?\"",
            "\"Don't stay at the Inn, I hear the food is terrible and it has rats.\"",
            "\"They told me that this was the off season!\"",
        ] },
        hasamulet: { o: 2, t: [
            "\"%pC!  And you found the Amulet of Yendor?  Amazing!",
            "",
            "\"But you can't keep it here in %H.  It won't be safe!",
            "",
            "\"Besides, the Amulet isn't for us %cp, it's for %d.  I've heard",
            "%dh has a temple on the Astral Plane, which incidentally is a gorgeous place",
            "to visit this time of year.  Find your way there, then offer it to %d",
            "on %dj high altar.  %dH'll be delighted to have it to %dIself at last!",
            "",
            "Safe journey, %p.\"",
        ] },
        killed_nemesis: { o: 2, t: [
            "%nC' body buckles.  As he gasps for breath, %nh manages to",
            "curse:",
            "",
            "\"You won't get away, %p!  My guys will come after you wherever",
            "you go, and take %o back for the Thieves.\"",
            "And he's gone.",
            "",
            "For a moment, a black cloaked figure flickers in the corner of your eye, and",
            "you thought you could hear hoofbeats.",
        ] },
        leader_first: { o: 2, t: [
            "\"Aloha %p, it's so good to see you!  How goes your Tour?",
            "",
            "Listen, I'm so sorry to cut your vacation short, but we've got a little bit",
            "of a situation here.  Somebody has to do something about",
            "%n!  Could that somebody be you?",
            "Let me take a look at you...\"",
        ] },
        leader_last: { o: 2, t: [
            "\"Oh, no, %p.  You're no %c.  Leave %H, and don't show your",
            "face here again.  Your membership of the %H Guild of Trespassers",
            "is revoked.  Aloha.\"",
        ] },
        leader_next: { t: [
            "\"Aloha again, %p.  Feeling ready this time?\"",
        ] },
        leader_other: { t: [
            "\"I hope you've prepared yourself this time.\"",
        ] },
        locate_first: { o: 2, t: [
            "This isn't the friendliest part of town.  There are Thieves' marks",
            "everywhere, and %ns flunkies creep along the alleyways.",
        ] },
        locate_next: { t: [
            "You know that this time you'll have to destroy %n.",
        ] },
        nemesis_first: { o: 2, t: [
            "\"So, %p, %l thinks you're gonna take",
            "%o from me.  How cute is that?",
            "",
            "\"He sends %ra to defeat me.  Me!  When this is over, I'll put you",
            "in cement shoes and throw you onto the river!\"",
        ] },
        nemesis_next: { t: [
            "\"I let you get away the last time, %p.  This",
            "time, I'll destroy you.\"",
        ] },
        nemesis_other: { o: 2, t: [
            "\"These meetings are starting to bore me.  You're eating into my precious",
            "scheming time.",
            "",
            "\"If you don't run away now, I'm gonna make you suffer so bad that %l",
            "will feel guilty for sending you here.\"",
        ] },
        nemesis_wantsit: { o: 2, t: [
            "\"You putz.  You don't even know how to use",
            "%o.  Give it back to me and I'll teach you,",
            "and together, we can rule %H.  And we really can!  I'm not just",
            "saying that so you'll give me %o back, I",
            "swear.  Thief's honor!",
            "",
            "\"But do it now, 'cause I'm running out of patience.\"",
        ] },
        nexttime: { t: [
            "Once again, you are back at %H.",
        ] },
        offeredit: { o: 2, t: [
            "%lC takes %o and",
            "flexes it in his hand, then looks up and smiles.",
            "",
            "\"%pC, while you were away, %d appeared to me, and suggested I",
            "transfer %o to you.  Carry it with you on",
            "your quest for the Amulet of Yendor, and you'll travel in good company.",
            "",
            "\"Remember -- there are some things gold can buy.  For everything else,",
            "there's %o.\"",
        ] },
        offeredit2: { o: 2, t: [
            "\"%oC is yours.  Don't leave home without it!",
            "%Z are right on the other side of the magic portal you used",
            "to get here.\"",
        ] },
        othertime: { t: [
            "You are back at %H.  Things are looking so dead,",
            "you feel there may soon be no %cp here at all.",
        ] },
        posthanks: { t: [
            "\"Just look at you, %p!  Tell me all about your Tour.  Did you",
            "find the Amulet of Yendor yet?\"",
        ] },
    },
    Val: {
        assignquest: { o: 2, t: [
            "\"It is not clear, %p, for my sight is limited without our relic.",
            "But it is now likely that you can defeat %n, and recover",
            "%o.",
            "",
            "\"A short time ago, %n and his minions attacked this place.  They",
            "opened the huge volcanic vents you %x about the hill, and attacked.  I knew",
            "that this was to come to pass, and had asked %d for a group of %gP",
            "to help defend this place.  The few you %x here are the mightiest of",
            "Valhalla's own, and are all that are left of one hundred %d sent.",
            "",
            "\"Despite the great and glorious battle we fought, %n managed at",
            "last to steal %o.  This has upset the balance of the universe,",
            "and unless %oh is returned into my care, %n may start Ragnarok.",
            "",
            "\"You must find the entrance to %i.  Travel downward",
            "from there and you will find %ns lair.  Defeat him and",
            "return %o to me.\"",
        ] },
        badalign: { o: 2, t: [
            "\"NO!  This is terrible.  I see you becoming an ally of %n, and",
            "leading his armies in the final great battles.  This must not come to",
            "pass!  You have strayed from the %a path.  You must purge yourself,",
            "and return here only when you have regained a state of purity.\"",
        ] },
        badlevel: { o: 2, t: [
            "\"I see you and %n fighting, %p.  But you are not prepared and",
            "shall die at %ns hand if you proceed.  No.  This will not do.",
            "Go back out into the world, and grow more experienced at the ways of war.",
            "Only when you have returned %Ra will you be able to defeat %n.\"",
        ] },
        discourage: { l: [
            "\"I am your death, %c.\"",
            "\"You cannot prevail, %r.  I have foreseen your every move.\"",
            "\"With you out of the way, Valhalla will be mine for the taking.\"",
            "\"I killed scores of %ds best when I took %o. Do you really think that one %c can stand against me?\"",
            "\"Who bears the souls of %cP to Valhalla, %r?\"",
            "\"No, %d cannot help you here.\"",
            "\"Some instrument of %d you are, %p.  You are a weakling!\"",
            "\"Never have I seen %ca so clumsy in battle.\"",
            "\"You die now, little %s.\"",
            "\"Your body I destroy now, your soul when my hordes overrun Valhalla!\"",
        ] },
        encourage: { l: [
            "\"Go with the blessings of %d.\"",
            "\"Call upon %d when you are in need.\"",
            "\"Use %o if you can.  It will protect you.\"",
            "\"Magical cold is very effective against %n.\"",
            "\"To face %n, you will need to be immune to fire.\"",
            "\"May %d strengthen your sword-arm.\"",
            "\"Trust in %d.  He will not desert you.\"",
            "\"It becomes more likely that Ragnarok will come with every passing moment. You must hurry, %p.\"",
            "\"If %n can master %o, he will be powerful enough to face %d far earlier than is fated.  This must not be!\"",
            "\"Remember your training, %p.  You can succeed.\"",
        ] },
        firsttime: { o: 2, t: [
            "You materialize at the base of a snowy hill.  Atop the hill sits",
            "a place you know well, %H.  You immediately realize",
            "that something here is very wrong!",
            "",
            "In places, the snow and ice have been melted into steaming pools of",
            "water.  Fumaroles and pools of bubbling lava surround the hill.",
            "The stench of sulphur is carried through the air, and you %x creatures",
            "that should not be able to live in this environment moving towards you.",
        ] },
        goal_first: { o: 2, t: [
            "Through clouds of sulphurous gasses, you %x a rock palisade",
            "surrounded with a moat of bubbling lava.  You remember the description",
            "from something that %l said.  This is the lair of %n.",
        ] },
        goal_next: { t: ["Once again, you stand in sight of %ns lair."] },
        gotit: { o: 2, t: [
            "As you pick up %o, your mind is suddenly filled with images,",
            "and you perceive all of the possibilities of each potential choice you",
            "could make.  As you begin to control and channel your thoughts, you",
            "realize that you must return %o to %l immediately.",
        ] },
        guardtalk_after: { l: [
            "\"Hail, and well met, brave %c.\"",
            "\"May %d guide your steps, %p.\"",
            "\"%lC told us you had succeeded!\"",
            "\"You recovered %o just in time, %p.\"",
            "\"Hail %d, for delivering %o back to us.\"",
        ] },
        guardtalk_before: { l: [
            "\"Hail, and well met, brave %c.\"",
            "\"May %d guide your steps, %p.\"",
            "\"%lC weakens.  Without %o, her foresight is dim.\"",
            "\"You must hurry, %p, else Ragnarok may well come.\"",
            "\"I would deal with this foul %n myself, but %d forbids it.\"",
        ] },
        hasamulet: { o: 2, t: [
            "\"Excellent, %p.  I see you have recovered the Amulet!",
            "",
            "\"You must take the Amulet to the Great Temple of %d, on the Astral",
            "Plane.  There you must offer the Amulet to %d.",
            "",
            "\"Go now, my %S.  I cannot tell you your fate, as the power of the",
            "Amulet interferes with mine.  I hope for your success.\"",
        ] },
        killed_nemesis: { o: 2, t: [
            "A look of surprise and horror appears on %ns face.",
            "",
            "    \"No!!!  %o has lied to me!  I have been misled!\"",
            "",
            "Suddenly, %n grasps his head and screams in agony, then dies.",
        ] },
        leader_first: { o: 2, t: [
            "\"Ah, %p, my %S.  You have returned to %H",
            "at last.  We are in dire need of your aid, but I must determine if you",
            "are yet ready for such an undertaking.",
            "",
            "\"Let me read your fate...\"",
        ] },
        leader_last: { o: 2, t: [
            "\"No, %p.  Your fate is sealed.  I must cast about for another",
            "champion.  Begone from my presence, and never return.  Know this, that",
            "you shall never succeed in this life, and Valhalla is denied to you.\"",
        ] },
        leader_next: { t: [
            "\"Let me read the future for you now, %p, perhaps you have managed to",
            "change it enough...\"",
        ] },
        leader_other: { t: [
            "\"Again, I shall read your fate, my %S.  Let us both hope that you have",
            "made changes to become ready for this task...\"",
        ] },
        locate_first: { o: 2, t: [
            "The ice and snow gives way to a valley floor.  You %x ahead of you",
            "a huge round hill surrounded by pools of lava.  This then is the entrance",
            "to %i.  It looks like you're not going to get in without",
            "a fight though.",
        ] },
        locate_next: { t: ["Once again, you stand before the entrance to %i."] },
        nemesis_first: { o: 2, t: [
            "\"So!  %lC has finally sent %ca to challenge me!",
            "",
            "\"I thought that mastering %o would enable me to challenge",
            "%d, but it has shown me that first I must kill you!  So come, little",
            "%s.  Once I defeat you, I can at last begin the final battle with %d.\"",
        ] },
        nemesis_next: { t: ["\"Again you challenge me, %r.  Good.  I will kill you now.\""] },
        nemesis_other: { t: ["\"Have you not learned yet?  You cannot defeat %n!\""] },
        nemesis_wantsit: { t: ["\"I will kill you, %c, and wrest %o from your mangled hands.\""] },
        nexttime: { t: ["Once again, you are near the abode of %l."] },
        offeredit: { o: 2, t: [
            "As you approach, %l rises and touches %o.",
            "",
            "\"You may take %o with you, %p.  I have removed from",
            "it the power to foretell the future, for that power no mortal should",
            "have.  Its other abilities, however, you have at your disposal.",
            "",
            "\"You must now begin in %ds name to search for the Amulet of Yendor.",
            "May your steps be guided by %d, my %S.\"",
        ] },
        offeredit2: { o: 2, t: [
            "\"Careful, %p!  %oC might break, and that would be",
            "a tragic loss.  You are its keeper now, and the time has come to",
            "resume your search for the Amulet.  %Z await your",
            "return through the magic portal that brought you here.\"",
        ] },
        othertime: { t: [
            "Again you materialize near %ls abode.  You have a nagging feeling",
            "that this may be the last time you come here.",
        ] },
        posthanks: { t: [
            "\"Greetings, %p.  I have not been able to pay as much attention to",
            "your search for the Amulet as I have wished.  How do you fare?\"",
        ] },
    },
    Wiz: {
        assignquest: { o: 2, t: [
            "\"Yes, %p, you truly are ready for this dire task.  Listen,",
            "carefully, for what I tell you now will be of vital importance.",
            "",
            "\"Since you left us to hone your skills in the world, we unexpectedly came",
            "under attack by the forces of %n.  As you know, we thought",
            "%n had perished at the end of the last age, but, alas, this was",
            "not the case.",
            "",
            "\"%nC sent an army of abominations against us.  Among them was a",
            "minion, mindless and ensorcelled, and thus, in the confusion, it was",
            "able to penetrate our defenses.  Alas, this creature has stolen",
            "%o and I fear has delivered %oh to %n.",
            "",
            "\"Over the years, I had woven most of my power into this amulet, and thus,",
            "without it, I have but a shadow of my former power, and I fear that I",
            "shall soon perish.",
            "",
            "\"You must travel to %i, and within its dungeons,",
            "find and overcome %n, and return %o to me.",
            "",
            "\"Go now, with %d, and complete this quest before it is too late.\"",
        ] },
        badalign: { o: 2, t: [
            "\"You amaze me, %p!  How many times did I tell you that the way of a mage",
            "is an exacting one.  One must use the world with care, lest one leave it",
            "in ruins and simplify the task of %n.",
            "",
            "\"You must go back and show your worthiness.  Do not return until you are",
            "truly ready for this quest.  May %d guide you in this task.\"",
        ] },
        badlevel: { o: 2, t: [
            "\"Alas, %p, you have not yet shown your proficiency as a worthy",
            "spellcaster.  As %ra, you would surely be overcome in the challenge",
            "ahead.  Go, now, expand your horizons, and return when you have attained",
            "renown as %Ra.\"",
        ] },
        discourage: { l: [
            "\"Your puny powers are no match for me, fool!\"",
            "\"When you are defeated, your torment will last for a thousand years.\"",
            "\"After your downfall, %p, I shall devour %l for dessert!\"",
            "\"Are you ready yet to beg for mercy?  I could be lenient...\"",
            "\"Your soul shall join the enslaved multitude I command!\"",
            "\"Your lack of will is evident, and you shall die as a result.\"",
            "\"Your faith in %d is for naught!  Come, submit to me now!\"",
            "\"A mere %r is nothing compared to my skill!\"",
            "\"So, you are the best hope of %l?  How droll.\"",
            "\"Feel my power, %c!  My victory is imminent!\"",
        ] },
        encourage: { l: [
            "\"Beware, for %n is immune to most magical attacks.\"",
            "\"To enter %i you must pass many traps.\"",
            "\"%nC may be vulnerable to physical attacks.\"",
            "\"%d will come to your aid when you call.\"",
            "\"You must utterly destroy %n.  He will pursue you otherwise.\"",
            "\"%oC is a mighty artifact.  With it you can destroy %n.\"",
            "\"Go forth with the blessings of %d.\"",
            "\"I will have my %gP watch for your return.\"",
            "\"Feel free to take any items in that chest that might aid you.\"",
            "\"You will know when %o is near.  Proceed with care!\"",
        ] },
        firsttime: { o: 2, t: [
            "You are suddenly in familiar surroundings.  You notice what appears to",
            "be a large, squat stone structure nearby.  Wait!  That looks like the",
            "tower of your former teacher, %l.",
            "",
            "However, things are not the same as when you were last here.  Mists and",
            "areas of unexplained darkness surround the tower.  There is movement in",
            "the shadows.",
            "",
            "Your teacher would never allow such unaesthetic forms to surround the",
            "tower...  unless something were dreadfully wrong!",
        ] },
        goal_alt: { t: ["You have returned to %ns lair."] },
        goal_first: { t: ["You feel your mentor's presence; perhaps %o is nearby."] },
        goal_next: { t: ["The aura of %o tingles at the edge of your perception."] },
        gotit: { o: 2, t: [
            "As you touch %o, its comforting power infuses you",
            "with new energy.  You feel as if you can detect others' thoughts flowing",
            "through it.  Although you yearn to wear %o and",
            "attack the Wizard of Yendor, you know you must return it to its rightful",
            "owner, %l.",
        ] },
        guardtalk_after: { l: [
            "\"I have some eye of newt to trade, do you have a spare blind-worm's sting?\"",
            "\"The magic portal now seems like it will remain stable for quite some time.\"",
            "\"Have you noticed how much stronger %l is since %o was recovered?\"",
            "\"Thank %d!  We weren't positive you would defeat %n.\"",
            "\"I, too, will venture into the world, because %n was but one of many evils to be vanquished.\"",
        ] },
        guardtalk_before: { l: [
            "\"Would you happen to have some eye of newt in that overstuffed pack, %s?\"",
            "\"Ah, the spell to create the magic portal worked.  Outstanding!\"",
            "\"Hurry!  %lC may not survive that casting of the portal spell!\"",
            "\"The spells of %n were just too powerful for us to withstand.\"",
            "\"I, too, will venture into the world, because %n is but one of many evils to be vanquished.\"",
        ] },
        hasamulet: { o: 2, t: [
            "\"Congratulations, %p.  I always knew that if anyone could succeed",
            "in defeating the Wizard of Yendor and his minions, it would be you.",
            "",
            "\"Go now, and take the Amulet to the Astral Plane.  Once there, present",
            "the Amulet on the altar of %d.  Along the way you shall pass through",
            "the four Elemental Planes.  These planes are like nothing you have ever",
            "experienced before, so be prepared!",
            "",
            "\"For this you were born, %s!  I am very proud of you.\"",
        ] },
        killed_nemesis: { o: 2, t: [
            "%nC, whose body begins to shrivel up, croaks out:",
            "",
            "    \"I shall haunt your progress until the end of time.  A thousand",
            "    curses on you and %l.\"",
            "",
            "Then, the body bursts into a cloud of choking dust, and blows away.",
        ] },
        leader_first: { o: 2, t: [
            "\"Come closer, %p, for my voice falters in my old age.",
            "Yes, I see that you have come a long way since you went out into the",
            "world, leaving the safe confines of this tower.  However, I must first",
            "determine if you have all of the skills required to take on the task",
            "I require of you.\"",
        ] },
        leader_last: { o: 2, t: [
            "\"You fool, %p!  Why did I waste all of those years teaching you",
            "the esoteric arts?  Get out of here!  I shall find another.\"",
        ] },
        leader_next: { t: ["\"Well, %p, you have returned.  Perhaps you are now ready...\""] },
        leader_other: { t: [
            "\"This is getting tedious, %p, but perseverance is a sign of a true mage.",
            "I certainly hope that you are truly ready this time!\"",
        ] },
        locate_first: { t: ["Wisps of fog swirl nearby.  You feel that %ns lair is close."] },
        locate_next: { t: ["You believe that you may once again invade %i."] },
        nemesis_first: { o: 2, t: [
            "\"Ah, I recognize you, %p.  So, %l has sent you to steal",
            "%o from me, hmmm?  Well, %lh is a fool to send such",
            "a mental weakling against me.",
            "",
            "\"Your destruction, however, should make for good sport.  In the end, you",
            "shall beg me to kill you!\"",
        ] },
        nemesis_next: { o: 2, t: [
            "\"How nice of you to return, %p!  I enjoyed our last meeting.  Are you",
            "still hungry for more pain?",
            "",
            "\"Come!  Your soul, like %o, shall soon be mine to command.\"",
        ] },
        nemesis_other: { t: [
            "\"I'm sure that your perseverance shall be the subject of innumerable",
            "ballads, but you shall not be around to hear them, I fear!\"",
        ] },
        nemesis_wantsit: { t: [
            "\"Thief!  %oC belongs to me, now.  I shall feed",
            "your living flesh to my minions.\"",
        ] },
        nexttime: { t: ["Once again, you are back at %H."] },
        offeredit: { o: 2, t: [
            "%lC notices %o in your possession,",
            "beams at you and says:",
            "",
            "    \"I knew you could defeat %n and retrieve",
            "    %o.  We shall never forget this",
            "    brave service.",
            "",
            "    \"Take %oh with you in your quest for the Amulet of Yendor.",
            "    I can sense that it has attuned %oiself to you already.",
            "",
            "    \"May %d guide you in your quest, and keep you from harm.\"",
        ] },
        offeredit2: { o: 2, t: [
            "\"You are the keeper of %o now.  It is time to",
            "recover the /other/ Amulet.  %Z await your return through",
            "the magic portal which brought you here.\"",
        ] },
        othertime: { t: [
            "You are back at %H.",
            "You have an odd feeling this may be the last time you ever come here.",
        ] },
        posthanks: { t: [
            "\"Come near, my %S, and share your adventures with me.",
            "So, have you succeeded in your quest for the Amulet of Yendor?\"",
        ] },
    },
};

// C ref: dat/quest.lua questtext.msg_fallbacks — a msgid the role section
// lacks is retried under this name before falling back to `common`.
const MSG_FALLBACKS = {"goal_alt":"goal_next"};
// C ref: src/role.c roles[] — the six quest columns js/role.js does not carry
// (homebase, intermed, ldrnum, guardnum, neminum, questarti), keyed by
// filecode.  `ldr`/`nem` already carry questpgr.c ldrname()/neminame()'s "the "
// prefix, which those two add for every species WITHOUT M2_PNAME (checked
// against monflags_data.js MFLAGS2 for all 26 names); `qarti` is
// the(artiname(questarti)), i.e. artilist.h's name with its leading "The"
// lowercased by objnam.c the().  `ldrgend`/`nemgend` are role.c:2036/2051's
// quest_status fields (0 male, 1 female, 2 neuter) — null where the species
// carries no gender flag and role_init picks one with rn2(100) (only Arc's
// Minion of Huhetotl and Wiz's Dark One).
const QUEST_ROLE_DATA = {
    Arc: { homebase: 'the College of Archeology', intermed: 'the Tomb of the Toltec Kings',
           ldr: 'Lord Carnarvon', ldrgend: 0, guard: 'student',
           nem: 'the Minion of Huhetotl', nemgend: null, qarti: 'the Orb of Detection' },
    Bar: { homebase: 'the Camp of the Duali Tribe', intermed: 'the Duali Oasis',
           ldr: 'Pelias', ldrgend: 0, guard: 'chieftain',
           nem: 'Thoth Amon', nemgend: 0, qarti: 'the Heart of Ahriman' },
    Cav: { homebase: 'the Caves of the Ancestors', intermed: "the Dragon's Lair",
           ldr: 'Shaman Karnov', ldrgend: 0, guard: 'neanderthal',
           nem: 'the Chromatic Dragon', nemgend: 1, qarti: 'the Sceptre of Might' },
    Hea: { homebase: 'the Temple of Epidaurus', intermed: 'the Temple of Coeus',
           ldr: 'Hippocrates', ldrgend: 0, guard: 'attendant',
           nem: 'the Cyclops', nemgend: 0, qarti: 'the Staff of Aesculapius' },
    Kni: { homebase: 'Camelot Castle', intermed: 'the Isle of Glass',
           ldr: 'King Arthur', ldrgend: 0, guard: 'page',
           nem: 'Ixoth', nemgend: 0, qarti: 'the Magic Mirror of Merlin' },
    Mon: { homebase: 'the Monastery of Chan-Sune', intermed: 'the Monastery of the Earth-Lord',
           ldr: 'the Grand Master', ldrgend: 0, guard: 'abbot',
           nem: 'Master Kaen', nemgend: 0, qarti: 'the Eyes of the Overworld' },
    Pri: { homebase: 'the Great Temple', intermed: 'the Temple of Nalzok',
           ldr: 'the Arch Priest', ldrgend: 0, guard: 'acolyte',
           nem: 'Nalzok', nemgend: 0, qarti: 'the Mitre of Holiness' },
    Ran: { homebase: "Orion's camp", intermed: 'the cave of the wumpus',
           ldr: 'Orion', ldrgend: 0, guard: 'hunter',
           nem: 'Scorpius', nemgend: 0, qarti: 'the Longbow of Diana' },
    Rog: { homebase: "the Thieves' Guild Hall", intermed: "the Assassins' Guild Hall",
           ldr: 'the Master of Thieves', ldrgend: 0, guard: 'thug',
           nem: 'the Master Assassin', nemgend: 0, qarti: 'the Master Key of Thievery' },
    Sam: { homebase: 'the Castle of the Taro Clan', intermed: "the Shogun's Castle",
           ldr: 'Lord Sato', ldrgend: 0, guard: 'roshi',
           nem: 'Ashikaga Takauji', nemgend: 0, qarti: 'the Tsurugi of Muramasa' },
    Tou: { homebase: 'Ankh-Morpork', intermed: "the Thieves' Guild Hall",
           ldr: 'Twoflower', ldrgend: 0, guard: 'guide',
           nem: 'the Master of Thieves', nemgend: 0,
           qarti: 'the Platinum Yendorian Express Card' },
    Val: { homebase: 'the Shrine of Destiny', intermed: 'the cave of Surtur',
           ldr: 'the Norn', ldrgend: 1, guard: 'warrior',
           nem: 'Lord Surtur', nemgend: 0, qarti: 'the Orb of Fate' },
    Wiz: { homebase: 'the Lonely Tower', intermed: 'the Tower of Darkness',
           ldr: 'Neferet the Green', ldrgend: 1, guard: 'apprentice',
           nem: 'the Dark One', nemgend: null, qarti: 'the Eye of the Aethiopica' },
};

function urole_filecode() {
    const rolenum = roles.findIndex((r) => r.mnum === (game.urole?.mnum));
    return roles[rolenum]?.filecode ?? null;
}
function qrole() {
    return QUEST_ROLE_DATA[urole_filecode()] ?? null;
}

// C ref: role.c:2058 role_init() "Fix up the quest nemesis" —
//   quest_status.nemgend = is_neuter(pm) ? 2 : is_female(pm) ? 1
//                          : is_male(pm) ? 0 : (rn2(100) < 50)
// so the rn2(100) fires exactly when this role's nemesis species carries none
// of M2_NEUTER/M2_FEMALE/M2_MALE.  QUEST_ROLE_DATA already records that as a
// null nemgend for every role.  Exported (read-only) because restore.c
// restgamestate() re-runs role_init() on every restore, and restore.js has to
// reproduce the draw without a second copy of the table.
export function quest_nemgend_or_null() {
    const q = qrole();
    return q ? (q.nemgend ?? null) : null;
}

// ── the readiness gate (C ref: quest.c chat_with_leader "Rule 5" tail) ───────
// C ref: include/quest.h
import { MIN_QUEST_ALIGN, align_original, purity_of, ok_to_quest } from './questok.js';
export { ok_to_quest };
const MIN_QUEST_LEVEL = 14; // at least this u.ulevel to start

// C ref: align.h/pray.c align_str() — the adjective form of an aligntyp.
const ALIGN_STR = { [A_LAWFUL]: 'lawful', [A_NEUTRAL]: 'neutral', [A_CHAOTIC]: 'chaotic' };

// C ref: u.ualignbase[A_ORIGINAL] — see js/questok.js align_original().
const an_ = (s) => just_an(s) + s;
const An_ = (s) => { const t = an_(s); return t.charAt(0).toUpperCase() + t.slice(1); };

// C ref: questpgr.c convert_arg() — the %<code> substitution table.  C's
// `default:` arm yields the EMPTY string, not a literal '%', and every code it
// can produce now has backing data (QUEST_ROLE_DATA above), so this is faithful
// rather than defensive.
function convert_arg(code) {
    const g = game;
    const rolenum = roles.findIndex((r) => r.mnum === (g.urole?.mnum));
    const female = !!g.flags?.female;
    const orig = align_original();
    const q = qrole();
    switch (code) {
    case 'p': return g.plname || '';
    case 'c': return (female && roles[rolenum]?.name?.f) || roles[rolenum]?.name?.m || '';
    case 'r': return rank_at_level(g.u?.ulevel || 1, g.urole?.mnum, female);
    case 'R': return rank_at_level(MIN_QUEST_LEVEL, g.urole?.mnum, female);
    case 's': return female ? 'sister' : 'brother';
    case 'S': return female ? 'daughter' : 'son';
    case 'l': return q?.ldr ?? '';
    case 'i': return q?.intermed ?? '';
    case 'o': return q?.qarti ?? '';
    // C: shorten "the Foo of Bar" to "the Foo" by truncating at " of ".
    case 'O': { const s = q?.qarti ?? ''; const k = s.indexOf(' of '); return k >= 0 ? s.slice(0, k) : s; }
    case 'n': return q?.nem ?? '';
    case 'g': return q?.guard ?? '';
    case 'G': return align_gtitle(rolenum, orig);
    case 'H': return q?.homebase ?? '';
    case 'a': return ALIGN_STR[orig] ?? 'neutral';
    case 'A': return ALIGN_STR[g.u?.ualign?.type] ?? 'neutral';
    case 'd': return align_gname(rolenum, orig);
    case 'D': return align_gname(rolenum, A_LAWFUL);
    case 'C': return 'chaotic';
    case 'N': return 'neutral';
    case 'L': return 'lawful';
    case 'x': return Blind() ? 'sense' : 'see';
    // C: svd.dungeons[0].dname — the first dungeon's name.
    case 'Z': return g.dungeons?.[0]?.dname ?? 'The Dungeons of Doom';
    case '%': return '%';
    default: return '';
    }
}

// C ref: include/role.h genders[] — { he, him, his } per MALE/FEMALE/NEUTRAL.
const GENDER_PRONOUNS = [
    { h: 'he', i: 'him', j: 'his' },
    { h: 'she', i: 'her', j: 'her' },
    { h: 'it', i: 'it', j: 'its' },
];

// C ref: questpgr.c qtext_pronoun() — replace a deity/leader/nemesis/artifact
// name with a pronoun.  `who` is one of d/l/n/o, `which` one of h/H/i/I/j/J.
function qtext_pronoun(who, which, argText) {
    const lw = which.toLowerCase();
    let pnoun;
    // C treats every artifact as neuter, and as PLURAL when its name is already
    // plural ("The Eyes of the Overworld") — that name is the only one in
    // artilist.h that trips either half of C's test.
    if (who === 'o' && /Eyes /.test(argText || '')) {
        pnoun = lw === 'h' ? 'they' : lw === 'i' ? 'them' : lw === 'j' ? 'their' : '?';
    } else {
        const q = qrole();
        const gend = who === 'd'
            // C ref: role.c:2085 quest_status.godgend = align_gtitle == "goddess".
            ? (align_gtitle(roles.findIndex((r) => r.mnum === (game.urole?.mnum)),
                            align_original()) === 'goddess' ? 1 : 0)
            : who === 'l' ? (q?.ldrgend ?? 0)
            // A null nemgend is role.c:2059's rn2(100) coin flip, which
            // allmain.js role_init() draws but does not keep; 0 (male) until it does.
            : who === 'n' ? (q?.nemgend ?? game.quest_status?.nemgend ?? 0)
            : 2;
        pnoun = GENDER_PRONOUNS[gend]?.[lw] ?? '?';
    }
    return (lw !== which) ? pnoun.charAt(0).toUpperCase() + pnoun.slice(1) : pnoun;
}

// C ref: questpgr.c convert_line() — %<arg><modifier>.  Deliberately SEPARATE
// from convert_line() above: that one is the 3-code partial the legacy intro
// screen already matches with, and widening its coverage would change text it
// currently renders correctly.
function qt_convert_line(line) {
    let out = '';
    for (let i = 0; i < line.length; i++) {
        // C: `case '%': if (*(c+1))` — a trailing '%' is copied verbatim.
        if (line[i] !== '%' || i + 1 >= line.length) { out += line[i]; continue; }
        i++;
        const arg = line[i];
        const cc = convert_arg(arg);
        switch (line[i + 1]) {
        case 'A': out += An_(cc); i++; break;
        case 'a': out += an_(cc); i++; break;
        // C: cvt_buf[0] = highc(cvt_buf[0]) — FIRST character only, not ucase.
        case 'C': out += cc.charAt(0).toUpperCase() + cc.slice(1); i++; break;
        // C: valid only for %d %l %n %o; for any other arg the modifier char
        // is put back and copied as ordinary text.
        case 'h': case 'H': case 'i': case 'I': case 'j': case 'J':
            if ('dlno'.includes(arg.toLowerCase())) {
                // C ref: questpgr.c convert_line: qtext_pronoun(*(c - 1), *c) passes the
                // original-case subject, so %Dh/%Oh fall to the neuter default.
                out += qtext_pronoun(arg, line[i + 1], cc);
                i++;
            } else out += cc;
            break;
        case 'P': out += makeplural(cc.charAt(0).toUpperCase() + cc.slice(1)); i++; break;
        case 'p': out += makeplural(cc); i++; break;
        case 'S': out += s_suffix(cc.charAt(0).toUpperCase() + cc.slice(1)); i++; break;
        case 's': out += s_suffix(cc); i++; break;
        case 't': out += (/^the /i.test(cc) ? cc.slice(4) : cc); i++; break;
        default: out += cc; break; // modifier slot holds ordinary text
        }
    }
    return out;
}

// C ref: questpgr.c:490 caches quest.lua's interpreter for this process.
// nhlib.lua shuffles align only on the first pager call, including legacy.
let questlua_loaded = false;
register_process_static(() => { questlua_loaded = false; });
undo_vars(() => [questlua_loaded], (v) => [questlua_loaded] = v);
function quest_lua_init() {
    if (!questlua_loaded) {
        rn2(3);
        rn2(2);
        questlua_loaded = true;
    }
}
// FIELDS.md 11.3 ScriptState questTextLoaded: whether that first call has run.
export const quest_text_loaded = () => questlua_loaded;
export function set_quest_text_loaded(loaded) { questlua_loaded = loaded; }

// C ref: questpgr.c deliver_by_pline() — one pline() per line of the raw text,
// each converted separately.  update_topl(), not pline(): C's pline routes
// through tty update_topl, which is what decides whether the next line fits
// after the current one or forces its own --More-- boundary.
async function deliver_by_pline(lines) {
    for (const l of lines) await update_topl(qt_convert_line(l));
}

// C ref: questpgr.c deliver_by_window() — create_nhwindow(NHW_TEXT), putstr
// each converted line, display_nhwindow(win, TRUE) (blocking --More--).
async function deliver_by_window(lines) {
    const g = game;
    // create_nhwindow()/display_nhwindow() implicitly flush any pending
    // NEED_MORE topline (e.g. teleds' "You materialize...") before painting
    // over it.  tty_display_nhwindow(WIN_MESSAGE) is a no-op while an
    // ESC-dismissed --More-- left WIN_STOP set (WIN_STOP == WIN_CANCELLED).
    await display_nhwindow_message();
    // C ref: wintty.c tty_putstr() NHW_TEXT -- every putstr()'d line is
    // compress_str()'d and, when longer than CO, broken at the last space.
    const { tty_putstr_text } = await import('./pager.js');
    const wrapped = [];
    for (const l of lines) tty_putstr_text(wrapped, qt_convert_line(l));
    renderWindowScreen(wrapped,
                       { footer: '--More--', footerRow: 23, footerCol: 0, modal: 'textwin' });
    await flush_screen(1);
    g._modal_screen = 'topl';
    for (;;) {
        const c = await nhgetch();
        if (xwaitforspace_quit(c)) break;
    }
    delete g._modal_screen;
    g._pending_message = '';
    // C ref: the topline is EMPTY once a text window has been dismissed, not
    // still-pending. Leaving our NEED_MORE flag set made update_topl treat the
    // NEXT message as an append onto an empty line, so it came out prefixed
    // with the two-space separator ("  You are currently 10 and require 20.").
    g._toplin = 0;
    g._toplinSoft = null;
    // C ref: wintty.c tty_dismiss_nhwindow() -> erase_menu_or_text(): a
    // full-screen text window is erased with docrt() + flush_screen(1).
    await docrt();
    await flush_screen(1);
}

// C ref: questpgr.c com_pager_core(section, msgid). Missing role messages
// retry under common without reinitializing the cached interpreter.
async function com_pager_core(section, msgid) {
    if (skip_pager(true)) return false;
    quest_lua_init();
    const sec = QUEST_TEXT[section];
    let m = sec?.[msgid];
    // C: questtext.msg_fallbacks[msgid] names an alternate id to retry in the
    // SAME section before giving up.
    let usedId = msgid;
    if (!m && MSG_FALLBACKS[msgid]) { usedId = MSG_FALLBACKS[msgid]; m = sec?.[usedId]; }
    if (!m) return false;
    let lines = m.t;
    if (!lines) {
        // C: an array-of-strings entry picks one line with rn2(nelems).
        if (!m.l || m.l.length < 2) return false;
        lines = [m.l[rn2(m.l.length)]];
    }
    // C: howtoput2i — 0 "default" becomes a window as soon as the raw text has
    // an embedded newline; 1 "pline" stays a pline even then.
    let output = m.o || 0;
    let synopsis = QUEST_SYNOPSIS[section]?.[usedId];
    if (output === 0 && lines.length > 1) {
        output = 2;
        // C: FIXME-fallback synopsis — "[" + text + "]" with newlines as spaces.
        if (!synopsis) synopsis = `[${lines.join(' ')}]`;
    }
    if (output === 0 || output === 1) await deliver_by_pline(lines);
    else await deliver_by_window(lines);
    // C: the synopsis bypasses message delivery but is available for ^P recall.
    if (synopsis) putmsghistory(qt_convert_line(synopsis), false);
    return true;
}

// C ref: questpgr.c qt_pager() — the role's own section, then `common`.
async function qt_pager(msgid) {
    if (!(await com_pager_core(urole_filecode(), msgid)))
        await com_pager_core('common', msgid);
}

// C ref: questpgr.c com_pager() — the `common` section only.  Exported for
// do.c:1918's quest-branch-entrance "telepathic message" (com_pager
// "quest_portal" / "quest_portal_again" / "quest_portal_demand").
export async function com_pager(msgid) {
    await com_pager_core('common', msgid);
}

// C ref: quest.c artitouch() — the first time the hero gains the quest
// artifact (invent.c addinv_core1), page "gotit" and exercise wisdom.  The
// caller has already done C's observe_object(obj).
export async function artitouch(_obj) {
    const q = game.quest_status || (game.quest_status = {});
    if (!q.touched_artifact) {
        /* only give this message once */
        q.touched_artifact = true;
        await qt_pager('gotit');
        exercise(A_WIS, true);
    }
}

// C ref: questpgr.c deliver_splev_message() (do.c:1858) — ported at the bottom
// of this file now; js/do.js:1162 still open-codes it inline.  Note that
// sp_lev.js:5529 DOES fill gl.lev_message from des.message() these days.

// ════════════════════════════════════════════════════════════════════════
// quest.c — the arrival hooks and the leader/nemesis/guardian dialogue.
// ════════════════════════════════════════════════════════════════════════

// C ref: quest.h `#define Qstat(x) (svq.quest_status.x)` — every quest.c flag
// lives in game.quest_status under its C field name (first_start, met_leader,
// got_quest, got_thanks, not_ready, pissed_off, killed_nemesis, killed_leader,
// made_goal, met_nemesis, first_locate, in_battle, cheater, touched_artifact,
// leader_m_id).  save.js/restore.js already round-trip that object.
function Qstat() {
    return game.quest_status || (game.quest_status = {});
}

function on_level(a, b) {
    return !!a && !!b && a.dnum === b.dnum && a.dlevel === b.dlevel;
}

// C ref: quest.c on_start() — "firsttime" on the very first arrival at the
// quest home level, then "nexttime"/"othertime" on any later arrival that came
// from a shallower level or another dungeon branch.
async function on_start() {
    const g = game, q = Qstat();
    if (!q.first_start) {
        await qt_pager('firsttime');
        q.first_start = true;
    } else if ((g.u.uz0?.dnum !== g.u.uz.dnum) || (g.u.uz0?.dlevel < g.u.uz.dlevel)) {
        await qt_pager((q.not_ready ?? 0) <= 2 ? 'nexttime' : 'othertime');
    }
}

// C ref: quest.c on_locate() — the locate messages only make sense arriving
// from above, but first_locate is set either way ("if we've arrived from below
// this will be a lie, but ... the level has now been seen").
async function on_locate() {
    const g = game, q = Qstat();
    const from_above = (g.u.uz0?.dlevel ?? 0) < g.u.uz.dlevel;
    if (q.killed_nemesis) return;
    if (!q.first_locate) {
        if (from_above) await qt_pager('locate_first');
        q.first_locate = true;
    } else if (from_above) {
        await qt_pager('locate_next');
    }
}

// C ref: quest.c on_goal().
async function on_goal() {
    const q = Qstat();
    if (q.killed_nemesis) return;
    if (!q.made_goal) {
        await qt_pager('goal_first');
        q.made_goal = 1;
    } else {
        /* Some QT_NEXTGOAL messages reference the quest artifact; find out if
           it is still present.  If not, request the alternate message
           (qt_pager() reverts to goal_next through msg_fallbacks when the role
           has no goal_alt; Arc/Sam/Ran/Val etc. do have one).  A hero who is
           already carrying it counts as absent from the level. */
        const whichobjchains = (1 << OBJ_FLOOR_Q) | (1 << OBJ_MINVENT_Q)
                               | (1 << OBJ_BURIED_Q);
        const qarti = find_quest_artifact(whichobjchains);
        await qt_pager(qarti ? 'goal_next' : 'goal_alt');
        if (q.made_goal < 7) q.made_goal++;
    }
}

// C ref: quest.c onquest() — called from do.c goto_level()'s arrival block.
// `Not_firsttime` is on_level(&u.uz0, &u.uz): a "level change" that stayed put
// delivers nothing.  C's Is_special() gate is subsumed by the three on_level
// tests below (the quest start/locate/goal levels are all special levels).
export async function onquest() {
    const g = game;
    if (g.u?.uevent?.qcompleted) return;
    if (on_level(g.u?.uz0, g.u?.uz)) return;
    if (!In_quest(g.u?.uz)) return;
    if (on_level(g.u.uz, g.qstart_level)) await on_start();
    else if (on_level(g.u.uz, g.qlocate_level)) await on_locate();
    else if (on_level(g.u.uz, g.nemesis_level)) await on_goal();
}

// C ref: win/tty/topl.c tty_yn_function() with resp == NULL — the unrestricted
// path. Three behaviours matter, and all three are load-bearing for boundaries:
//   1. if the topline is unacknowledged, more() FIRST (its own input boundary);
//   2. toplin is then set to TOPLINE_SPECIAL_PROMPT, a state update_topl will
//      not append onto, so the prompt REPLACES the pending line instead of
//      being concatenated after two spaces (it would otherwise fit, and be);
//   3. the prompt is the bare query plus one trailing space — a NULL response
//      set adds no " [yn]" list and no " (y)" default suffix, and brings no
//      space/return-means-default mapping: the next char is returned verbatim.
// clean_up then leaves toplin = TOPLINE_NON_EMPTY, i.e. nothing pending, so a
// window opened straight afterwards must not emit a --More-- of its own.
async function yn_unrestricted(query) {
    const g = game;
    /* C ref: quest.c:167 yn_function("adjust?", 0, 'y', TRUE) -- addcmdq arm first */
    const queued = await yn_cmdq_answer(null, 'y');
    if (queued !== null) return queued;
    if (g._toplin === 1 /* NEED_MORE */) await topl_more();
    // Write + flush the prompt the way display.js y_n() does rather than via
    // update_topl: update_topl only mutates state, so without an explicit
    // flush the boundary captures the PREVIOUS frame (the --More-- we just
    // acknowledged). y_n also drops the prompt's trailing space for the same
    // reason C's is invisible — nothing is ever printed at that column.
    g._toplin = 0;
    // C ref: topl.c tty_yn_function() — custompline() of the prompt
    // remember_topl()s the old top line; clean_up rewrites gt.toplines as
    // prompt + key2txt(answer), the ^P ring's next entry.
    remember_topl();
    g._toplines = '';
    g._pending_message = query;
    g._prevmsg = query + ' '; // topl.c:431 custompline() -> pline.c:282
    await flush_screen(1);
    // C ref: topl.c yn_function() — the cursor parks one column past the prompt
    // (the trailing space position), clamped to the last screen column.
    const disp = g.nhDisplay;
    if (disp?.setCursor) disp.setCursor(Math.min(query.length + 1, 79), 0);
    const c = await nhgetch();
    yn_prompt_history(query + ' ', key2txt(c));
    g._toplin = 0;
    const ans = String.fromCharCode(c);
    await yn_cmdq_save(ans);
    return ans;
}

// C ref: quest.c not_capable()
function not_capable() {
    return (game.u?.ulevel ?? 1) < MIN_QUEST_LEVEL;
}

// C ref: quest.c ok_to_quest() and is_pure()'s result live in js/questok.js (a
// leaf module, so early-loaded callers need not import this file).

// C ref: quest.c is_pure(). The wizard-mode `talk` block is NOT debug noise we
// can skip: it prints to the topline and PROMPTS, so it owns input boundaries.
// yn_function(query, (char *) 0, 'y', TRUE) with a NULL response set takes tty
// topl.c's unrestricted path — no " (y)" suffix appended to the prompt, no
// space/return-means-default mapping — it prints the query and returns the very
// next character verbatim. So answering with anything but 'y' (seed0361 answers
// 'z') leaves the record alone and the hero fails the purity test.
async function is_pure(talk) {
    const u = game.u || {};
    const orig = align_original();
    // C's `wizard` (debug mode) is flags.debug here, matching bones.js is_wizard().
    if (game.flags?.debug && talk) {
        if (u.ualign?.type !== orig) {
            await update_topl(`You are currently ${align_str(u.ualign?.type)} instead of ${align_str(orig)}.`);
        } else if ((u.ualignbase?.[0 /* A_CURRENT */] ?? orig) !== orig) {
            await update_topl('You have converted.');
        } else if ((u.ualign?.record ?? 0) < MIN_QUEST_ALIGN) {
            await update_topl(`You are currently ${u.ualign?.record ?? 0} and require ${MIN_QUEST_ALIGN}.`);
            if (await yn_unrestricted('adjust?') === 'y') u.ualign.record = MIN_QUEST_ALIGN;
        }
    }
    return purity_of();
}

// C ref: quest.c expulsion(seal) — expel the hero to the stairs on the parent
// of the quest dungeon.  Assumes the hero is in the quest dungeon and that
// there is a single branch to and from it.  The move is SCHEDULED
// (schedule_goto), so it lands after the current command, in moveloop_core's
// `if (u.utotype) deferred_goto()`.
async function expulsion(seal) {
    const g = game, u = g.u;
    const { dungeon_branch, remdun_mapseen } = await import('./dungeon.js');
    const { nomul } = await import('./hack.js');
    const br = dungeon_branch('The Quest');
    if (!br) return;
    const dest = (br.end1.dnum === u.uz.dnum) ? br.end2 : br.end1;
    let portal_flag = u.uevent?.qexpelled ? UTOTYPE_NONE : UTOTYPE_PORTAL;
    if (seal) portal_flag |= UTOTYPE_RMPORTAL;
    nomul(0); /* stop running */
    // Cycle break: do.js imports this module for onquest().
    const { schedule_goto } = await import('./do.js');
    schedule_goto(dest, portal_flag, null, null);
    if (seal) { /* remove the portal to the quest - sealing it off */
        if (!u.uevent) u.uevent = {};
        const reexpelled = u.uevent.qexpelled;

        u.uevent.qexpelled = 1;
        remdun_mapseen(game.quest_dnum);
        /* Delete the near portal now; the far (main dungeon side) portal will
           be deleted as part of arrival on that level. */
        const { deltrap } = await import('./trap.js');
        const t = (g.level?.traps || []).find((tr) => tr.ttyp === MAGIC_PORTAL);
        if (t) deltrap(t); /* (display might be briefly out of sync) */
        else if (!reexpelled)
            await impossible('quest portal already gone?');
    }
}

// C ref: quest.c finish_quest(obj) — either you've returned to the quest
// leader while carrying the quest artifact or you've just thrown it to/at
// him or her.  If quest completion text hasn't been given yet, give it now.
// Otherwise give another message about the character keeping the artifact and
// using the magic portal to return to the dungeon.  Also called if the hero
// throws or kicks an invocation item (probably the Bell) at the leader.
// `obj` is the quest artifact or thrown unique item or faux AoY; possibly null
// if carrying the Amulet.
export async function finish_quest(obj) {
    const u = game.u;
    const O = await import('./mkobj.js');
    const I = await import('./invent.js');
    if (obj && !is_quest_artifact(obj)) {
        /* tossed an invocation item (or [fake] AoY) at the quest leader */
        if (Deaf_hero())
            return; /* optional (unlike quest completion) so skip if deaf */
        /* do ID first so that the message identifying the item will refer to
           it by name (and so justify the ID we already gave...) */
        I.fully_identify_obj(obj);
        /* update_inventory() is not necessary or helpful here because item
           was thrown, so isn't currently in inventory anyway */
        if (obj.otyp === O.AMULET_OF_YENDOR) {
            await qt_pager('hasamulet');
        } else if (obj.otyp === await fake_amulet_otyp()) {
            await update_topl('"Sorry to say, this is a mere imitation of the true Amulet of Yendor."');
        } else {
            const { the } = await import('./objnam.js');
            await update_topl(`"Ah, I see you've found ${the(I.xname(obj))}."`);
        }
        return;
    }

    const q = Qstat();
    let otmp;
    if (u.uhave?.amulet) {
        /* has the amulet in inventory -- most likely the player has already
           completed the quest and stopped in on her way back up, but it's not
           impossible to have gotten the amulet before formally presenting the
           quest artifact to the leader. */
        await qt_pager('hasamulet');
        /* leader IDs the real amulet but ignores any fakes */
        if ((otmp = I.carrying(O.AMULET_OF_YENDOR))) {
            I.fully_identify_obj(otmp);
            I.update_inventory();
        }
    } else {
        /* normal quest completion; threw artifact or walked up carrying it */
        await qt_pager(!q.got_thanks ? 'offeredit' : 'offeredit2');
        /* should have obtained bell during quest;
           if not, suggest returning for it now */
        if (!I.carrying(O.BELL_OF_OPENING))
            await com_pager('quest_complete_no_bell');
    }
    q.got_thanks = true;

    if (obj) {
        if (!u.uevent) u.uevent = {};
        u.uevent.qcompleted = 1; /* you did it! */
        /* behave as if leader imparts sufficient info about the
           quest artifact */
        I.fully_identify_obj(obj);
        I.update_inventory();
    }
}

// C ref: objects.h FAKE_AMULET_OF_YENDOR resolved by name (mkobj.js does not
// export it).
async function fake_amulet_otyp() {
    const { objects } = await import('./mkobj.js');
    return objects.findIndex((o) => o && o.name === 'cheap plastic imitation of the Amulet of Yendor');
}

// C ref: quest.c chat_with_leader().
async function chat_with_leader(mtmp) {
    const g = game, u = g.u, q = Qstat();
    if (!mtmp.mpeaceful || q.pissed_off) return;

    /*  Rule 0: Cheater checks. */
    if (u.uhave?.questart && !q.met_nemesis)
        q.cheater = true;

    /*  It is possible for you to get the amulet without completing
     *  the quest.  If so, try to induce the player to quest.
     */
    if (q.got_thanks) {
        /* Rule 1: You've gone back with/without the amulet. */
        if (u.uhave?.amulet)
            await finish_quest(null);

        /* Rule 2: You've gone back before going for the amulet. */
        else
            await qt_pager('posthanks');

    /* Rule 3: You've got the artifact and are back to return it. */
    } else if (u.uhave?.questart) {
        const otmp = (g.invent || []).find((o) => is_quest_artifact(o));
        await finish_quest(otmp);

    /* Rule 4: You haven't got the artifact yet. */
    } else if (q.got_quest) {
        await qt_pager('encourage');

    /* Rule 5: You aren't yet acceptable - or are you? */
    } else {
        let purity = 0;

        if (!q.met_leader) {
            await qt_pager('leader_first');
            q.met_leader = true;
            q.not_ready = 0;
        } else
            await qt_pager('leader_next');

        /* the quest leader might have passed through the portal into
           the regular dungeon; none of the remaining make sense there */
        if (!on_level(u.uz, g.qstart_level))
            return;

        const { noit_mon_nam } = await import('./do_name.js');
        if (not_capable()) {
            await qt_pager('badlevel');
            exercise(A_WIS, true);
            await expulsion(false);
        } else if ((purity = await is_pure(true)) < 0) {
            if (!q.pissed_off) {
                await com_pager('banished');
                q.pissed_off = true;
                await expulsion(false);

                /* being expelled is hardly an achievement but none of the
                   other livelog classifications fit */
                livelog_printf(LL_ACHIEVE,
                    `${noit_mon_nam(mtmp)} has expelled you from the quest`);
            }
        } else if (purity === 0) {
            await qt_pager('badalign');
            q.not_ready = 1;
            exercise(A_WIS, true);
            await expulsion(false);
        } else { /* You are worthy! */
            await qt_pager('assignquest');
            exercise(A_WIS, true);
            q.got_quest = true;

            /* phrasing is a bit clumsy but allows #chronicle to provide a
               clue to players who are reaching the quest for first time;
               matters most for Home 1 that has stairs down which aren't
               easily found */
            livelog_printf(LL_ACHIEVE,
                `${noit_mon_nam(mtmp)} has granted access to proceed deeper into the quest`);
        }
    }
}

// C ref: quest.c nemdead() — called from mon.c m_detach() when the hero's
// nemesis dies; delivers the "killed_nemesis" text once.
export async function nemdead() {
    const q = Qstat();
    if (!q.killed_nemesis) {
        q.killed_nemesis = true;
        await qt_pager('killed_nemesis');
    }
}

// C ref: quest.c leaddead() — called from mon.c m_detach() when a quest leader
// dies.  (C's own TODO: no killed_leader text.)
export function leaddead() {
    const q = Qstat();
    if (!q.killed_leader) q.killed_leader = true;
}

// C ref: quest.c nemesis_stinks(mx, my) — cloud of stinking gas around a dying
// nemesis.  The hero is not made responsible for the cloud even if the hero
// just killed the nemesis.
export async function nemesis_stinks(mx, my) {
    const save_mon_moving = game.context?.mon_moving;
    if (!game.context) game.context = {};
    game.context.mon_moving = true;
    const { create_gas_cloud } = await import('./region.js');
    await create_gas_cloud(mx, my, 5, 8);
    game.context.mon_moving = save_mon_moving;
}

// C ref: quest.c leader_speaks(mtmp) — the leader's own turn (dochug ->
// quest_talk) once it is released from STRAT_WAITFORU.
export async function leader_speaks(mtmp) {
    const q = Qstat();
    /* maybe you attacked leader? */
    if (!mtmp.mpeaceful) {
        if (!q.pissed_off) {
            /* again, don't end it permanently if the leader gets angry
             * since you're going to have to kill him to go questing... :)
             * ...but do only show this crap once. */
            await qt_pager('leader_last');
        }
        q.pissed_off = true;
        mtmp.mstrategy &= ~STRAT_WAITMASK; /* end the inaction */
    }
    /* the quest leader might have passed through the portal into the
       regular dungeon; if so, mustn't perform "backwards expulsion" */
    if (!on_level(game.u?.uz, game.qstart_level))
        return;

    if (!q.pissed_off)
        await chat_with_leader(mtmp);
}

// C ref: quest.c chat_with_nemesis() — #chat with the nemesis.
async function chat_with_nemesis() {
    /*  The nemesis will do most of the talking, but... */
    await qt_pager('discourage');
    const q = Qstat();
    if (!q.met_nemesis) q.met_nemesis = 1;
}

// C ref: quest.c chat_with_guardian().
async function chat_with_guardian() {
    /*  These guys/gals really don't have much to say... */
    if (game.u?.uhave?.questart && Qstat().killed_nemesis)
        await qt_pager('guardtalk_after');
    else
        await qt_pager('guardtalk_before');
}

// C ref: quest.c quest_stat_check() — monmove.c:715 runs this at the top of
// EVERY dochug pass; Qstat(in_battle) is the only thing it writes and
// nemesis_speaks() below is its only reader.
export function quest_stat_check(mtmp, helpless, near) {
    if (msound_of(mtmp?.data) === MS_NEMESIS)
        Qstat().in_battle = (!helpless && !!near);
}

// C ref: quest.c nemesis_speaks() — the nemesis's own turn, from dochug()'s
// quest_talk() (phase four, hero-adjacent and not helpless).
export async function nemesis_speaks() {
    const q = Qstat();
    if (!q.in_battle) {
        if (game.u?.uhave?.questart) await qt_pager('nemesis_wantsit');
        else if (q.made_goal === 1 || !q.met_nemesis) await qt_pager('nemesis_first');
        else if ((q.made_goal ?? 0) < 4) await qt_pager('nemesis_next');
        else if (q.made_goal < 7) await qt_pager('nemesis_other');
        else if (!rn2(5)) await qt_pager('discourage');
        if ((q.made_goal ?? 0) < 7) q.made_goal = (q.made_goal ?? 0) + 1;
        q.met_nemesis = true;
    } else if (!rn2(5)) { /* he will spit out random maledictions */
        await qt_pager('discourage');
    }
}

// C ref: quest.c — identity survives polymorph and is assigned by makemon().
function is_quest_leader(mtmp) {
    return !!mtmp && mtmp.m_id === game.quest_status?.leader_m_id;
}

// C ref: quest.c quest_chat() — the #chat entry point (sounds.c domonnoise's
// MS_LEADER/MS_NEMESIS/MS_GUARDIAN arm).
export async function quest_chat(mtmp) {
    if (is_quest_leader(mtmp)) {
        await chat_with_leader(mtmp);
        /* leader might have become pissed during the chat */
        if (Qstat().pissed_off) {
            const { setmangry } = await import('./uhitm.js');
            await setmangry(mtmp, false);
        }
        return;
    }
    const ms = msound_of(mtmp?.data);
    if (ms === MS_NEMESIS) await chat_with_nemesis();
    else if (ms === MS_GUARDIAN) await chat_with_guardian();
    else {
        const { mon_nam } = await import('./do_name.js');
        await impossible(`quest_chat: Unknown quest character ${mon_nam(mtmp)}.`);
    }
}

// C ref: mon.c angry_guards(silent) — anger the Minetown watch; TRUE if any
// peaceful watchman was found.
export async function angry_guards(silent) {
    const { canspotmon } = await import('./uhitm.js');
    const { m_next2u } = await import('./monmove.js');
    let ct = 0, nct = 0, sct = 0, slct = 0;
    for (const mtmp of (game.level?.monsters || [])) {
        if (!mtmp || mtmp.mhp <= 0) continue;
        const nm = mtmp.data?.name;
        if (!((nm === 'watchman' || nm === 'watch captain') && mtmp.mpeaceful)) continue;
        ct++;
        if (canspotmon(mtmp) && mtmp.mcanmove) {
            if (m_next2u(mtmp)) nct++;
            else sct++;
        }
        if (mtmp.msleeping || mtmp.mfrozen) {
            slct++;
            mtmp.msleeping = 0;
            mtmp.mfrozen = 0;
        }
        mtmp.mpeaceful = 0;
    }
    if (!ct) return false;
    if (!silent) {
        if (slct)
            await update_topl(`The guard${slct > 1 ? 's' : ''} wake${slct === 1 ? 's' : ''} up.`);
        if (nct)
            await update_topl(`The guard${nct === 1 ? '' : 's'} get${nct === 1 ? 's' : ''} angry!`);
        else if (sct)
            await update_topl(`${sct === 1 ? 'An angry' : 'Angry'} guard${sct === 1 ? '' : 's'} ${
                sct === 1 ? 'is' : 'are'} approaching!`);
        else
            await You_hear(`the shrill sound of ${ct === 1 ? "a guard's" : "guards'"} whistle${ct === 1 ? '' : 's'}.`);
    }
    return true;
}

// C ref: quest.c prisoner_speaks(mtmp) — a freed (STRAT_WAITMASK) prisoner
// wakes, turns peaceful and angers the guards.
async function prisoner_speaks(mtmp) {
    // STRAT_WAITMASK: const.js (== monflag.h STRAT_CLOSE | STRAT_WAITFORU)
    if (mtmp.data?.name === 'prisoner' && (mtmp.mstrategy & STRAT_WAITMASK)) {
        const { canseemon_shared } = await import('./display.js');
        const { Monnam } = await import('./do_name.js');
        if (canseemon_shared(mtmp)) await update_topl(`${Monnam(mtmp)} speaks:`);
        await update_topl('"I\'m finally free!"');
        mtmp.mstrategy &= ~STRAT_WAITMASK;
        mtmp.mpeaceful = 1;
        adjalign(3);
        await angry_guards(false);
    }
}

// C ref: quest.c quest_talk() — the monster's-own-turn entry point (monmove.c
// dochug, once the STRAT_CLOSE/STRAT_WAITFORU freeze is released): leader,
// nemesis and prisoner arms.
export async function quest_talk(mtmp) {
    if (is_quest_leader(mtmp)) { await leader_speaks(mtmp); return; }
    if (msound_of(mtmp?.data) === MS_NEMESIS) await nemesis_speaks();
    else if (msound_of(mtmp?.data) === MS_DJINNI_Q) await prisoner_speaks(mtmp);
}
const MS_DJINNI_Q = 29;   // monflag.h MS_DJINNI


// C ref: role.c roles[] — the four quest columns quest_info() reads.  js/role.js
// carries none of them and QUEST_ROLE_DATA above stores the FORMATTED names
// (ldrname()/neminame() output, the(artiname()) output), so the numeric ids are
// resolved back out of those strings once, by name.  Resolving by name is the
// house rule here: a mons[] or artilist[] reshuffle cannot silently re-point it.
let _qnums = new Map();
// C ref: gu.urole.questarti -- the hero's quest artifact index (0 if none).
export function quest_artifact_num() { return quest_nums().questarti; }
function quest_nums() {
    const code = urole_filecode();
    if (_qnums.has(code)) return _qnums.get(code);
    const q = QUEST_ROLE_DATA[code];
    const nums = { questarti: 0, ldrnum: NON_PM_Q, neminum: NON_PM_Q,
                   guardnum: NON_PM_Q };
    if (q) {
        // ldr/nem carry ldrname()/neminame()'s "the " prefix; guard does not.
        nums.ldrnum = pmidx_of_qname(q.ldr);
        nums.neminum = pmidx_of_qname(q.nem);
        nums.guardnum = pmidx_of_qname(q.guard);
        nums.questarti = artiidx_of_qname(q.qarti);
    }
    _qnums.set(code, nums);
    return nums;
}
// C ref: mondata.h NON_PM.
const NON_PM_Q = -1;
function pmidx_of_qname(nm) {
    if (!nm) return NON_PM_Q;
    const bare = /^the /i.test(nm) ? nm.slice(4) : nm;
    return name_to_pmidx(bare) ?? NON_PM_Q;
}
// C ref: artifact.c artiname(a) == artilist[a].name; the() lowercases the
// leading "The", which is how QUEST_ROLE_DATA.qarti was written.
function artiidx_of_qname(nm) {
    if (!nm) return 0;
    const want = nm.toLowerCase();
    for (let i = 1; i < artilist.length; i++) {
        const n = artilist[i]?.name;
        if (n && n.toLowerCase() === want) return i;
    }
    return 0;
}

// C ref: questpgr.c:31 quest_info(typ) — the four role fields the quest code
// asks for by MS_* sound.  C's `default:` is an impossible() and returns 0.
export function quest_info(typ) {
    const nums = quest_nums();
    switch (typ) {
    case 0:
        return nums.questarti;
    case MS_LEADER:
        return nums.ldrnum;
    case MS_NEMESIS:
        return nums.neminum;
    case MS_GUARDIAN:
        return nums.guardnum;
    default:
        void impossible(`quest_info(${typ})`);
    }
    return 0;
}
// makemon needs this synchronously; importing questpgr there creates a cycle.
hooks.quest_info = quest_info;

// C ref: mondata.h type_is_pname(ptr) — M2_PNAME, "Lord Carnarvon" vs "the
// Grand Master".
function type_is_pname_q(ptr) {
    return !!ptr && (mflags2_of(ptr) & M2_PNAME) !== 0;
}
// C ref: `&mons[i]`.
function qmons(i) { return (i >= 0) ? monster_by_pmidx(i) : null; }

// C ref: questpgr.c:50 ldrname() — "return your role leader's name".  Writes
// gn.nambuf, which the caller must use before the next ldrname()/neminame().
export function ldrname() {
    const i = quest_nums().ldrnum;
    const ptr = qmons(i);
    // C: Sprintf(nambuf, "%s%s", type_is_pname ? "" : "the ", pmnames[NEUTRAL]).
    // QUEST_ROLE_DATA.ldr above is this same string, precomputed.
    if (!ptr) return QUEST_ROLE_DATA[urole_filecode()]?.ldr ?? '';
    game._nambuf = `${type_is_pname_q(ptr) ? '' : 'the '}${ptr.name}`;
    return game._nambuf;
}

// C ref: questpgr.c:61 intermed() — "return your intermediate target string".
export function intermed() {
    return QUEST_ROLE_DATA[urole_filecode()]?.intermed ?? '';
}

// C ref: questpgr.c:67 is_quest_artifact(otmp).  js/invent.js:370 holds a
// same-named PRIVATE copy that is a hardcoded `return false`, so every caller
// there (invent.js:5315 the launcher bonus, bones.js:862's deps hook,
// readobjnam.js:1215) behaves as if the hero can never hold a quest artifact.
// The fix is to delete that stub and export this one, not to keep both.
export function is_quest_artifact(otmp) {
    return (otmp.oartifact === quest_nums().questarti);
}

// C ref: obj.h Has_contents(obj) — a container with something in it.  A cobj
// chain is an array in this port.
function has_contents_q(otmp) {
    const c = otmp.cobj;
    return Array.isArray(c) ? c.length > 0 : !!c;
}
// A chain C walks by ->nobj is usually an array here; accept either so the walk
// below reads like the C.
function as_ochain(v) {
    if (!v) return [];
    if (Array.isArray(v)) return v;
    const out = [];
    for (let p = v; p; p = p.nobj) out.push(p);
    return out;
}

// C ref: questpgr.c:73 find_qarti(ochain) — depth-first over one object chain,
// descending into containers.  Order matters: C checks the object itself before
// its contents, and returns the FIRST match in chain order.
export function find_qarti(ochain) {
    for (const otmp of as_ochain(ochain)) {
        if (is_quest_artifact(otmp))
            return otmp;
        let qarti;
        if (has_contents_q(otmp) && (qarti = find_qarti(otmp.cobj)) !== null)
            return qarti;
    }
    return null;
}

// C ref: questpgr.c:89 find_quest_artifact(whichchains) — "check several object
// chains for the quest artifact to determine whether it is present on the
// current level".  whichchains is a bitmask of (1 << OBJ_*).
export function find_quest_artifact(whichchains) {
    let qarti = null;

    if ((whichchains & (1 << OBJ_INVENT_Q)) !== 0)
        qarti = find_qarti(game.invent);
    if (!qarti && (whichchains & (1 << OBJ_FLOOR_Q)) !== 0)
        qarti = find_qarti(game.level?.objects);
    if (!qarti && (whichchains & (1 << OBJ_MINVENT_Q)) !== 0)
        for (const mtmp of (game.level?.monsters || [])) {
            if (deadmonster_q(mtmp))
                continue;
            if ((qarti = find_qarti(mtmp.minvent)) !== null)
                break;
        }
    if (!qarti && (whichchains & (1 << OBJ_MIGRATING_Q)) !== 0) {
        /* check migrating objects and minvent of migrating monsters */
        for (const mtmp of (game.migrating_mons || [])) {
            if (deadmonster_q(mtmp))
                continue;
            if ((qarti = find_qarti(mtmp.minvent)) !== null)
                break;
        }
        if (!qarti)
            qarti = find_qarti(game.migrating_objs);
    }
    if (!qarti && (whichchains & (1 << OBJ_BURIED_Q)) !== 0)
        qarti = find_qarti(game.level?.buriedobjlist);

    return qarti;
}
// C ref: obj.h OBJ_* where_obj codes (const.js exports them; kept local so this
// block adds no import edge).
const OBJ_FLOOR_Q = 1, OBJ_INVENT_Q = 3, OBJ_MINVENT_Q = 4,
      OBJ_MIGRATING_Q = 5, OBJ_BURIED_Q = 6;
// C ref: monst.h DEADMONSTER(mon).
function deadmonster_q(mon) { return !mon || (mon.mhp != null && mon.mhp < 1); }

// C ref: questpgr.c:124 neminame() — "return your role nemesis' name".
export function neminame() {
    const i = quest_nums().neminum;
    const ptr = qmons(i);
    if (!ptr) return QUEST_ROLE_DATA[urole_filecode()]?.nem ?? '';
    game._nambuf = `${type_is_pname_q(ptr) ? '' : 'the '}${ptr.name}`;
    return game._nambuf;
}

// C ref: questpgr.c:134 guardname() — "return your role leader's guard monster
// name".  No "the " prefix: C returns the bare pmname.
export function guardname() {
    const i = quest_nums().guardnum;
    const ptr = qmons(i);
    if (!ptr) return QUEST_ROLE_DATA[urole_filecode()]?.guard ?? '';
    return ptr.name;
}

// C ref: questpgr.c:142 homebase() — "return your role leader's location".
export function homebase() {
    return QUEST_ROLE_DATA[urole_filecode()]?.homebase ?? '';
}

// C ref: questpgr.c:459 skip_pager(common) — "WIZKIT: suppress plot feedback if
// starting with quest artifact".  `common` is UNUSED in C.
export function skip_pager(_common) {
    if (game.program_state?.wizkit_wishing)
        return true;
    return false;
}

// C ref: questpgr.c:468 com_pager_core()'s rawtext arm shares the cached
// interpreter but returns text without delivery, array selection or synopsis.
function com_pager_core_rawtext(section, msgid) {
    if (skip_pager(true))
        return null;
    quest_lua_init();
    const sec = QUEST_TEXT[section];
    let m = sec?.[msgid];
    if (!m && MSG_FALLBACKS[msgid]) m = sec?.[MSG_FALLBACKS[msgid]];
    if (!m) return null;
    // C's get_table_str_opt(L, "text", NULL): the single `text` string, with the
    // newlines this port's `t` array was split on put back.
    return m.t ? m.t.join('\n') : null;
}

// C ref: questpgr.c:150 stinky_nemesis(mon) — "returns 1 if nemesis death
// message mentions noxious fumes, otherwise 0; does not display the message".
// The `mon` argument is nhUse()d in C: the text is always the HERO's role's,
// "even if not appropriate for 'mon'".
export function stinky_nemesis(_mon) {
    let mesg = com_pager_core_rawtext(urole_filecode(), 'killed_nemesis');
    let res = 0;

    /* this is somewhat fragile; it assumes that when both {noxious or
       poisonous or toxic} and {gas or fumes} are present, the latter
       refers to the former rather than to something unrelated; it does
       make sure that fumes occurs after noxious rather than before */
    if (mesg) {
        /* change newlines into spaces to cope with "...noxious\nfumes..." */
        mesg = mesg.split('\n').join(' ');

        // C: strstri() is case-insensitive and returns a POINTER, so the second
        // test searches only the tail from the first hit onward.
        const low = mesg.toLowerCase();
        let p = low.indexOf('noxious');
        if (p < 0) p = low.indexOf('poisonous');
        if (p < 0) p = low.indexOf('toxic');
        if (p >= 0) {
            const tail = low.slice(p);
            if (tail.includes(' gas') || tail.includes(' fumes'))
                res = 1;
        }
    }
    return res;
}

// C ref: questpgr.c:655 deliver_splev_message() — "special levels can include a
// custom arrival message; display it".  "There's no provision for delivering via
// window instead of pline."  js/do.js:1162 open-codes the same three lines.
export async function deliver_splev_message() {
    if (game.lev_message) {
        // deliver_by_pline() takes the already-split lines here; C hands it the
        // whole string and copynchars() stops at each newline.
        await deliver_by_pline(String(game.lev_message).split('\n'));

        game.lev_message = null;
    }
}
export { QUEST_ROLE_DATA };
