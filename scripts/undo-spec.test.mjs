// phase2/UNDO.md rules checked through the Phase II session API: undo across
// level changes plays on exactly as a game that never made the undone moves,
// and an imported game takes its undo option and undo conduct from the save.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createSession, importLivesnap } from '../js/phase2.js';
import { game } from '../js/gstate.js';

const config = {
    seed: 4242, datetime: '20261106021354',
    nethackrc: 'OPTIONS=name:Wiz,role:Valkyrie,race:human,gender:female,align:lawful\n'
        + 'OPTIONS=playmode:debug,!autopickup,!tutorial,suppress_alert:3.4.3\n',
};
const storage = () => {
    const data = new Map();
    return {
        getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, String(v)),
        removeItem: (k) => data.delete(k), get length() { return data.size; },
        key: (i) => [...data.keys()][i] ?? null,
    };
};
// A new game, past the intro text to its first command prompt.
const open = async () => {
    const { session, observation } = await createSession(config, { storage: storage() });
    for (let obs = observation; obs.phase !== 'command';) obs = await session.step('\r');
    return session;
};
const play = async (session, keys) => {
    const out = [];
    for (const k of keys) out.push(await session.step(k));
    return out;
};
const text = (obs) => obs.screen.cells.map((row) => row.map((c) => c.ch).join('')).join('\n');
const teleport = (n) => `\x16${n}\n`;   // wizard-mode level teleport

test('undo across level changes, then a different move, matches a fresh game', async () => {
    const before = teleport(3) + 'hhjj' + teleport(5) + 'llkk' + teleport(2) + 'ss' + teleport(4);
    const detour = teleport(3) + 'jjj' + teleport(5) + 'hh';
    const after = teleport(2) + 'll' + teleport(3) + 'kk' + teleport(5) + 's';
    let session = await open();
    await play(session, before);
    const moves = (await play(session, detour)).filter((o) => o.phase === 'command').length;
    const undone = (await play(session, `${moves}\x1a`)).at(-1);
    assert.deepEqual([undone.rng, undone.animationFrames], [[], []]);
    const got = await play(session, after);
    await session.close();
    session = await open();
    await play(session, before);
    const want = await play(session, after);
    await session.close();
    want.forEach((obs, i) => {
        assert.equal(text(got[i]), text(obs), `screen after key ${i}`);
        assert.deepEqual(got[i].rng, obs.rng, `PRNG calls after key ${i}`);
    });
});

test('an imported game takes its undo option and undo conduct from the save', async () => {
    const session = await open();
    // undo then a new move (conduct 1), then turn `undo` (page 5, g) off in
    // the full options menu
    await play(session, '\x12\x1a\x12#optionsfull\n>>>>g\n');
    const record = JSON.parse(JSON.stringify(await session.exportLivesnap()));
    await session.close();
    assert.equal(record.settings.historyEnabled, false);
    const resumed = (await importLivesnap(record, config, { storage: storage() })).session;
    assert.equal(game.u.uconduct.reserved1, 1);
    const obs = await resumed.step('\x1a');
    assert.equal(text(obs).split('\n')[0].trimEnd(), 'Suspend command not available.');
    await resumed.close();
});
