// sys/share/posixregex.c:66-104: regcomp(REG_EXTENDED | REG_NOSUB) and
// regexec in the Linux recorder's C locale. Both inputs are byte strings.
const classes = {
    alnum: 'A-Za-z0-9', alpha: 'A-Za-z', blank: '\\t ', cntrl: '\\x01-\\x1f\\x7f',
    digit: '0-9', graph: '\\x21-\\x7e', lower: 'a-z', print: '\\x20-\\x7e',
    punct: '\\x21-\\x2f\\x3a-\\x40\\x5b-\\x60\\x7b-\\x7e',
    space: '\\x09-\\x0d ', upper: 'A-Z', xdigit: '0-9A-Fa-f',
};
const wordOps = {
    w: '\\w', W: '[^\\w\\x00]', s: '[' + classes.space + ']', S: '[^\\x00' + classes.space + ']',
    b: '\\b', B: '\\B', '<': '\\b(?=\\w)', '>': '\\b(?!\\w)', '`': '^', "'": '(?![^\\x00])',
};
const byte = (code) => '\\x' + code.toString(16).padStart(2, '0');
const bracketError = 'Unmatched [, [^, [:, [., or [=';
const badRepeat = 'Invalid preceding regular expression';

// Parse the POSIX bracket grammar before emitting a JS character class:
// a backslash here is ordinary, ']' can be the first member, and only a
// single-byte collating symbol (not a class) can be a range endpoint.
function bracket(src, start) {
    let i = start + 1;
    const negated = src[i] === '^';
    if (negated) i++;
    if (i === src.length) return { error: 'Invalid regular expression' };
    const first = i;
    let body = '', pending = -1, range = false;
    for (; i < src.length; i++) {
        const ch = src[i];
        if (ch === ']' && i !== first) {
            if (pending >= 0) body += byte(pending);
            return { end: i + 1, source: '[' + (negated ? '^\\x00' : '') + body + ']' };
        }
        if (ch === '-' && i !== first && !range && src[i + 1] !== ']') {
            if (pending < 0) return { error: 'Invalid range end' };
            range = true;
            continue;
        }
        let c = ch.charCodeAt(0);
        const kind = src[i + 1];
        if (ch === '[' && (kind === ':' || kind === '.' || kind === '=')) {
            const end = src.indexOf(kind + ']', i + 2);
            if (end < 0) return { error: bracketError };
            if (range && kind !== '.') return { error: 'Invalid range end' };
            const name = src.slice(i + 2, end);
            i = end + 1;
            if (kind === ':') {
                if (!Object.hasOwn(classes, name)) return { error: 'Invalid character class name' };
            } else if (name.length !== 1) return { error: 'Invalid collation character' };
            if (kind !== '.') {
                if (pending >= 0) body += byte(pending);
                body += kind === ':' ? classes[name] : byte(name.charCodeAt(0));
                pending = -1;
                continue;
            }
            c = name.charCodeAt(0);
        }
        if (range) {
            if (c < pending) return { error: 'Invalid range end' };
            body += byte(pending) + '-' + byte(c);
            pending = -1;
            range = false;
        } else {
            if (pending >= 0) body += byte(pending);
            pending = c;
        }
    }
    return { error: bracketError };
}

const cstring = (s) => { const i = s.indexOf('\0'); return i < 0 ? s : s.slice(0, i); };

export function ere_compile(pattern) {
    const src = cstring(pattern);
    let i = 0, groups = 0, closed = 0, error = null;
    const refs = new Set();
    // glibc posix/regcomp.c: parse_reg_exp, parse_sub_exp, parse_dup_op.
    const expression = (nested) => {
        const incoming = closed;
        let alternatives = 0, source = '';
        while (i < src.length && !error) {
            const ch = src[i++];
            if (nested && ch === ')') { closed |= alternatives; return source; }
            if (ch === '|') {
                alternatives |= closed;
                closed = incoming;
                source += '|';
                continue;
            }
            let atom, anchor = false;
            if (ch === '(') {
                const n = ++groups;
                const sub = expression(true);
                if (n <= 9) closed |= 1 << n;
                atom = `(?<g${n}>(?:${sub}))`;
            } else if (ch === '[') {
                const b = bracket(src, i - 1);
                if (b.error) { error = b.error; break; }
                i = b.end;
                atom = b.source;
            } else if (ch === '\\') {
                if (i === src.length) { error = 'Trailing backslash'; break; }
                const e = src[i++];
                if (e >= '1' && e <= '9') {
                    if (!(closed & (1 << Number(e)))) { error = 'Invalid back reference'; break; }
                    refs.add(Number(e));
                    atom = `(?=[^\\x00]*\\k<p${e}>(?![\\s\\S]))\\k<g${e}>`;
                } else if (Object.hasOwn(wordOps, e)) {
                    anchor = !'wWsS'.includes(e);
                    atom = wordOps[e];
                } else atom = byte(e.charCodeAt(0));
            } else if ('*+?{'.includes(ch)) { error = badRepeat; break; }
            else if (ch === '^' || ch === '$') {
                anchor = true;
                atom = ch === '^' ? '^' : '(?![^\\x00])';
            } else atom = ch === '.' ? '[^\\x00]' : byte(ch.charCodeAt(0));
            while (i < src.length && '*+?{'.includes(src[i]) && !error) {
                if (anchor) { error = badRepeat; break; }
                let op = src[i++];
                if (op === '{') {
                    const end = src.indexOf('}', i);
                    if (end < 0) { error = 'Unmatched \\{'; break; }
                    const m = /^(\d*)(?:,(\d*))?$/.exec(src.slice(i, end));
                    if (!m || (!m[1] && m[2] === undefined)) { error = 'Invalid content of \\{\\}'; break; }
                    const lo = Math.min(32768, Number(m[1]));
                    const hi = m[2] === undefined ? lo : m[2] ? Math.min(32768, Number(m[2])) : Infinity;
                    if (hi < lo) { error = 'Invalid content of \\{\\}'; break; }
                    if (lo > 32767 || (hi !== Infinity && hi > 32767)) { error = 'Regular expression too big'; break; }
                    op = `{${lo}${lo === hi ? '' : ',' + (hi === Infinity ? '' : hi)}}`;
                    i = end + 1;
                }
                // GNU ERE repetition operators compose, rather than denoting
                // ECMAScript lazy matching or an invalid repeated quantifier.
                atom = `(?:${atom})${op}`;
            }
            source += atom;
        }
        closed |= alternatives;
        if (nested && !error) error = 'Unmatched ( or \\(';
        return source;
    };
    let source = expression(false);
    if (error) return { error };
    if (refs.size) {
        // JS matches a backreference to a nonparticipating group as empty.
        // Mark participation by capturing the C string's terminator inside
        // the referenced group. The lookahead at the reference checks it.
        source = source.replace(/\(\?<g(\d+)>/g, (s, n) => refs.has(+n)
            ? s + `(?=[^\\x00]*(?<p${n}>\\x00))` : s);
        const re = new RegExp('^[^\\x00]*?(?:' + source + ')');
        return { regex: { test: (s) => re.test(cstring(s) + '\0') } };
    }
    const re = new RegExp(source);
    return { regex: { test: (s) => re.test(cstring(s)) } };
}
