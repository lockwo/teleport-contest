// Validation for the Phase II extension host (phase2/extensions/API.md).
// importTree resolves module specifiers in the validated file tree. Before
// play, validateContent and validateDefinition check the exported declarations.
// During play, checkExtensionState checks already-cloned JSON against portable State limits.

// Manifest and declaration field helpers (API.md "Module identity and loading", §2).
export const inRange = (value, low, high) => Number.isSafeInteger(value) && value >= low && value <= high;
export const isList = (value, min, max = min) => Array.isArray(value) && inRange(value.length, min, max);
export const onMap = (x, y) => inRange(x, 1, 79) && inRange(y, 0, 20);
export const matches = (value, pattern) => typeof value === 'string' && pattern.test(value);
const matching = pattern => value => matches(value, pattern);
const displayName = matching(/^[ -~]{1,40}$/);
export const title = matching(/^[ -~]{1,60}$/);
const line = matching(/^[ -~]{1,80}$/);
const stateKey = matching(/^[a-z][a-z0-9_]{1,31}$/);
// A relative path in the module tree, without a '..' component.
const modulePath = matching(/^(?!\/|(.*\/)?\.\.\/)[\w./-]*\.mjs$/);
const pathParts = path => path.split('/').filter(part => part && part !== '.');
const levelId = matching(/^[a-z][a-z0-9-]{1,31}$/);
export const isRecord = value => value && typeof value === 'object' && !Array.isArray(value);
export const typeError = message => { throw new TypeError(message); };
export const invalid = subject => typeError(`Invalid ${subject}`);
export const extensionError = id => rule => typeError(`Extension ${id}: ${rule}`);

// Content vocabulary (API.md §2 "content"): map spec names to engine constants.
// monattk.h: attack types are AT_ numbers, damage types AD_ numbers.
export const attacks = {
    claw: 1, bite: 2, kick: 3, butt: 4, touch: 5, sting: 6,
    hug: 7, spit: 10, breath: 12, gaze: 15, tentacle: 16, weapon: 254,
};
export const damages = {
    physical: 0, magic_missile: 1, fire: 2, cold: 3, sleep: 4,
    shock: 6, poison: 7, acid: 8, blind: 11, stun: 12, slow: 13,
    paralyze: 14, drain_life: 15, drain_energy: 16, wound_legs: 17,
    stick: 19, rust: 24, confuse: 25, drain_dexterity: 30,
    drain_constitution: 31, disease: 33, decay: 34, hallucinate: 36, corrode: 42,
};
// monflag.h: M1_CARNIVORE, M1_HERBIVORE, both (M1_OMNIVORE) and M1_METALLIVORE.
export const diets = { none: 0, carnivore: 0x20000000, herbivore: 0x40000000, omnivore: 0x60000000, metal: 0x80000000 };
// A resistance is the MR_ bit of its place in the list.
export const resistances = ['fire', 'cold', 'sleep', 'disintegration', 'shock', 'poison', 'acid', 'stone'];
// monflag.h: MS_BELLOW (4) is not a declarable sound. No declaration can give undefined.
export const sounds = ['silent', 'bark', 'mew', 'roar', undefined, 'growl', 'squeak', 'squawk',
    'chirp', 'hiss', 'buzz', 'grunt', 'neigh', 'moo', 'wail'];
export const monsterNumbers = {
    level:['mlevel', 0, 49], speed:['mmove', 0, 60], ac:['ac', -40, 10],
    magic_resistance:['mr', 0, 100], alignment:['maligntyp', -20, 20],
    weight:['cwt', 0, 30000], nutrition:['cnutrit', 0, 30000],
};

// API.md §1 "Persistent State" and phase2/state/FIELDS.md §4.1.1.
// `value` is already a JSON clone (or read from a save). It starts at
// depth five in the global State document.
export function checkExtensionState(key, value) {
    if (typeof key !== 'string') typeError('Extension state key must be a string');
    if (key === '__host_enabled' && value !== true) invalid('extension enabled flag');
    const tooLong = s => typeof s === 'string' && s.length > 1048576 && [...s].length > 1048576;
    function visit(k, v, depth) {
        if (k === '__proto__' || (k === 'constructor' && v && Object.hasOwn(v, 'prototype')))
            typeError('Unsafe extension state member');
        if (depth > 256 || tooLong(k) || tooLong(v))
            typeError('Extension state exceeds save limits');
        if (v && typeof v === 'object')
            for (const name of Object.keys(v)) visit(name, v[name], depth + 1);
    }
    visit(key, value, 5);
}

// Resolve only relative imports within the supplied, validated in-memory tree.
// A file with a top-level let or var gets a per-game URL so state starts over
// with each install (API.md "Persistence"), as does every file importing it.
// Other files share the native ESM cache across games.
let installs = 0;
export async function importTree({ record, files }, fail) {
    const generation = ++installs;
    const urls = { __proto__: null };
    function resolve(from, spec) {
        if (!/^\.\.?\//.test(spec)) fail(`external import ${spec}`);
        const parts = [];
        // The first '..' steps from the importing file to its directory.
        for (const part of pathParts(`${from}/../${spec}`))
            if (part !== '..') parts.push(part);
            else if (!parts.pop()) fail(`import outside module tree: ${spec}`);
        return parts.join('/');
    }
    // The private function appended to each file for its dynamic imports goes
    // through the same resolver and native ESM cache. Rebind it on every install.
    // The call keeps its text: import(v) can also head a method.
    const bridge = `data:text/javascript,export let load;export function bind(f){load=f}#${record.id}`;
    // Visit JavaScript tokens, skipping comments and literal text (but not
    // expressions inside templates). Only specifiers and import(...) change.
    function rewriteModuleImports(path, importers = []) {
        if (urls[path]) return urls[path];
        if (importers.includes(path)) fail(`cyclic static import ${path}`);
        const source = files.get(path) ?? fail(`missing module file ${path}`);
        let local = '__nh_import';
        while (source.includes(local)) local += '_';
        // A lone quote is still a token (.) if the literal is unfinished, and a template
        // may end with the file. The module loader reports syntax errors after
        // rewriting its specifiers.
        const token = /(\s+|\/\/[^\r\n\u2028\u2029]*|\/\*[\s\S]*?\*\/)|(["'])(?:\\[\s\S]|(?!\2)[^\\])*\2|[$\w]+|./sy;
        const template = /(?:\\[\s\S]|[^\\`$]|\$(?!\{))*(?:`|(\$\{))?/y;
        const regexp = /(?:\\.|\[(?:\\.|[^\]\\\r\n])*\]|[^/\\[\r\n])+\/[a-z]*/iy;
        const out = []; // the text taken so far, one entry for each match
        const braces = []; // those now open: true for a template's
        let pos = 0, generationTag = '', before = '', prev = '', prevIndex;
        function take(pattern) {
            pattern.lastIndex = pos;
            const match = pattern.exec(source);
            if (match) {
                pos = pattern.lastIndex;
                out.push(match[0]);
            }
            return match;
        }
        while (pos < source.length) {
            let [t, ignored] = take(token);
            if (ignored) continue;
            if (t === '`' || (t === '}' && braces.pop())) {
                // Code follows the opening of a substitution, else the literal ends.
                t = take(template)[1] ? '' : '`';
                if (!t) braces.push(true);
            } else if (t === '/' && (!prev || /^(?:[([{:;,=!?&|*+%~-]|return|throw|yield|case|await|void|typeof|delete|>)$/.test(prev))) {
                if (take(regexp)) t = '/regexp/';
            } else if (t === '{') braces.push(false);
            else if (/^["']/.test(t) && (prev === 'from' || prev === 'import')) {
                // Let the JS engine decode escapes in a quoted specifier. t
                // is exactly one string token, never an arbitrary expression.
                const spec = t.includes('\\') ? Function(`"use strict"; return ${t}`)() : t.slice(1, -1);
                out[out.length - 1] = JSON.stringify(rewriteModuleImports(resolve(path, spec), [...importers, path]));
            } else if (t === '(' && prev === 'import' && before !== '.' && before !== '#') {
                out[prevIndex] = local;
            } else if (!braces.length && (t === 'let' || t === 'var')) generationTag = `?${generation}`;
            before = prev;
            prev = t;
            prevIndex = out.length - 1;
        }
        out.push(`\nimport {load as ${local}_load} from "${bridge}";`,
            `\nfunction ${local}(spec,options){return ${local}_load("${path}",spec,options)}\n`);
        return urls[path] = 'data:text/javascript,'
            + encodeURIComponent(`${out.join('')}\n//# sourceURL=extension:${record.id}/${path}${generationTag}\n`);
    }
    (await import(bridge)).bind(async (from, spec, options) => import(rewriteModuleImports(resolve(from, String(spec))), options));
    return import(rewriteModuleImports(pathParts(record.entry).join('/')));
}

const name = value => displayName(value) && !value.includes(':');
const isNew = (seen, value, fail) => seen.has(value) ? fail(`duplicate ${value}`) : seen.add(value);
export const hasName = (table, value) => typeof value === 'string' && Object.hasOwn(table, value);

// Closed record validation, shared by module.json, exported declarations and
// api arguments. `rules` lists every member allowed and is checked in its
// order: { member: check }. An empty rule, [], leaves the member to the caller.
// An absent member is undefined to its check.
export function checkRecord(record, rules, label, fail) {
    if (!isRecord(record) || Object.keys(record).some(key => !Object.hasOwn(rules, key))) fail(`invalid ${label} fields`);
    for (const [key, check] of Object.entries(rules))
        if (typeof check === 'function' && !check(record[key], fail)) fail(`invalid ${label} ${key}`);
    return true;
}
const optional = check => (value, fail) => value === undefined || check(value, fail);
export const boolean = optional(value => typeof value === 'boolean');
const integer = (low, high) => optional(value => inRange(value, low, high));
// A list of `min` to `max` records, each one a `label` that follows `rules`.
const recordList = (min, max, label, rules) => (value, fail) => isList(value, min, max)
    && [...value].every(element => checkRecord(element, rules, label, fail));

// JSON with object keys sorted (arrays keep their order): equal for records
// that differ only in key order.
export const canonicalJSON = value => JSON.stringify(value, (name, member) => isRecord(member)
    ? Object.fromEntries(Object.keys(member).sort().map(key => [key, member[key]])) : member);

// API.md "Module identity and loading": validate the whole record without
// evaluating any code. Only the .mjs files go into the import tree.
export function readModuleManifest(record, ids, files) {
    const fail = extensionError(record?.id);
    checkRecord(record, { id: [], entry: [], files: isRecord }, 'module record', fail);
    for (const [path, source] of Object.entries(record.files)) {
        if (typeof source !== 'string' || (path !== 'module.json' && !modulePath(path))) fail(`invalid file ${path}`);
        const canonical = pathParts(path).join('/');
        if (files.has(canonical)) fail(`duplicate file ${path}`);
        files.set(canonical, source);
    }
    files.delete('module.json');
    let manifest;
    try { manifest = JSON.parse(record.files['module.json']); } catch { fail('missing or invalid module.json'); }
    checkRecord(manifest, {
        id: id => matches(id, /^[a-z][a-z0-9_-]{1,31}$/) && id === record.id && isNew(ids, id, fail),
        version: version => inRange(version, 1, Infinity),
        name: title,
        description: matching(/^[ -~]{0,160}$/),
        defaultEnabled: value => typeof value === 'boolean',
        entry: entry => modulePath(entry) && entry === record.entry && entry in record.files,
        // This host supports no other branch, and no added one, with `replaces` or without.
        adds: branch => branch === undefined || fail(`unsupported added branch ${branch}`),
        replaces: (branch = 'sokoban') => branch === 'sokoban' || fail(`unsupported replacement branch ${branch}`),
    }, 'module.json', fail);
    return { ...manifest, files, record };
}

const attackRules = {
    type: type => hasName(attacks, type),
    damage: optional(damage => hasName(damages, damage)),
    dice: dice => inRange(dice, 0, 100),
    sides: sides => inRange(sides, 0, 100),
};

// Content field tables. An empty rule defers validation of a material, a color
// or a `like` prototype to the registry (extensions.js register).
const contentRules = {
    object: {
        weight: integer(0, 30000), cost: integer(0, 30000),
        invokable: boolean, holds: boolean, fixed: optional(line),
        material: [],
        like: [],
    },
    monster: {
        ...Object.fromEntries(Object.entries(monsterNumbers).map(([key, [, low, high]]) => [key, integer(low, high)])),
        flying: boolean, breathless: boolean, no_corpse: boolean, killer: optional(name),
        diet: optional(diet => hasName(diets, diet)),
        sound: value => sounds.includes(value),
        // A list without duplicates or unknown names is as long as its part of the vocabulary.
        resistances: (values = []) => Array.isArray(values)
            && resistances.filter(r => values.includes(r)).length === values.length,
        attacks: optional(recordList(0, 6, 'attack', attackRules)),
        color: [],
        like: [],
    },
    artifact: { object: [], cost: integer(0, 100000), identified: boolean, name },
};

// Content declarations (API.md §2). One index checks uniqueness across all
// kinds and queues each declaration for registration in that same order.
// Do not register anything until all fields, including attacks, are valid.
export function validateContent(content, fail) {
    const declarations = new Map();
    checkRecord(content, {
        namespace: stateKey, objects: Array.isArray, monsters: Array.isArray, artifacts: optional(Array.isArray),
    }, 'content', fail);
    // livesnap.schema.json phase2Added*Type keys: mod:<namespace>:<local>.
    const typeId = new RegExp(`^${content.namespace}:[a-z][a-z0-9_]{1,31}$`);
    for (const [kind, rules] of Object.entries(contentRules)) {
        for (const spec of content[kind + 's'] ?? []) {
            if (!matches(spec?.id, typeId) || declarations.has(spec.id)) fail('invalid or duplicate type id');
            const { id, name: typeName = id.split(':')[1].replaceAll('_', ' ') } = spec;
            declarations.set(id, { kind, spec, typeName });
            checkRecord(spec, { id: [], name: optional(name), ...rules }, kind, fail);
            if (kind === 'artifact' && declarations.get(spec.object)?.kind !== 'object')
                fail('artifact must use an owned object type');
            if (spec.holds !== undefined && !['large box', 'chest'].includes(spec.like)) fail('holds requires a box prototype');
        }
    }
    return declarations;
}

// Branch definition (API.md §2): only upward Sokoban replacements are supported.
// Check entry-to-top level IDs/builders and distinct saved state keys.
export function validateDefinition(definition, fail) {
    const ids = new Set(), keys = new Set();
    const newKey = value => stateKey(value) && isNew(keys, value, fail), optionalKey = optional(newKey);
    checkRecord(definition, {
        id: levelId,
        nativeRole: value => value === 'sokoban',
        direction: value => value === 'up',
        displayName, rulesName: optional(displayName),
        levels: recordList(1, 5, 'level', {
            id: id => levelId(id) && isNew(ids, id, fail),
            build: value => typeof value === 'function',
            completionState: newKey,
            displayName: optional(displayName),
            stashState: optionalKey, floatState: optionalKey, reflectionState: optionalKey,
            waterNames: optional(recordList(1, Infinity, 'water name', {
                name: matching(/^[a-z][a-z ]{0,29}$/),
                // [lx, ly, hx, hy]: 0 <= lx <= hx <= 79 and 0 <= ly <= hy <= 20.
                area: optional(area => isList(area, 4) && inRange(area[0], 0, area[2]) && inRange(area[2], 0, 79)
                    && inRange(area[1], 0, area[3]) && inRange(area[3], 0, 20)),
            })),
        }),
        conducts: optional(recordList(0, 4, 'conduct', { state: newKey, text: title })),
    }, 'definition', fail);
}
