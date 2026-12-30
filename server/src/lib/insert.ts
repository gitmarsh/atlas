/* Puts values where {{Name}} stands in a script, so that a value stays a value: whatever quotes, dollar signs or
   semicolons it has, it can neither break the script nor run as a part of it. To do that, the script is read once to
   know whether a place is code, inside quotes, or somewhere no value can go safely; such a place is refused with a
   word on what to do instead. */
export type Syntax = 'powershell' | 'bash' | 'python' | 'batch' | 'json' | 'text';
export interface Value { text: string; type: 'text' | 'number' | 'switch' | 'login'; user?: string; /** A custom field of NinjaOne, read when the script runs there. It takes the place of the text. */ read?: string }
export interface Problem { line: number; name: string; what: string }

export const BLANK = /\{\{\s*([A-Za-z_][\w-]*)\s*\}\}/g;
export class Refused extends Error {}
const refuse = (what: string): never => { throw new Refused(what); };

const SQ = '\'\u2018\u2019\u201a\u201b', DQ = '"\u201c\u201d\u201e'; // PowerShell takes typographic quotes for quotes
const psSingle = (s: string) => s.replace(new RegExp(`[${SQ}]`, 'g'), (q) => q + q);
const psDouble = (s: string) => s.replace(new RegExp(`[${DQ}\`]`, 'g'), (q) => q + q).replace(/\$/g, () => '`$');
const shSingle = (s: string) => s.replace(/'/g, () => "'\\''"), pyInner = (s: string) => JSON.stringify(s).slice(1, -1).replace(/'/g, () => "\\'");
const isNumber = (s: string) => /^-?\d+(\.\d+)?$/.test(s);
const secure = (s: string) => `(ConvertTo-SecureString '${psSingle(s)}' -AsPlainText -Force)`;
const credential = (v: Value) => `(New-Object System.Management.Automation.PSCredential('${psSingle(v.user ?? '')}', ${secure(v.text)}))`;
const batchText = (s: string) => (/["\r\n]/.test(s) ? refuse('The value has a quote or a line break in it, which a batch file cannot hold') : s.replace(/%/g, '%%'));
/** Outside PowerShell a login is user:password, as curl and others take it. */
const both = (v: Value) => (v.type === 'login' ? `${v.user ?? ''}:${v.text}` : v.text);
function check(syntax: Syntax, v: Value): void {
  if (v.text.includes('\0')) refuse('The value holds a character no script can');
  if (v.type === 'number' && syntax !== 'text' && !isNumber(v.text)) refuse('This is not a number');
}

/** The command that reads a field of NinjaOne on the device the script runs on. */
function reading(syntax: Syntax, name: string): string {
  if (!/^[A-Za-z_][\w-]*$/.test(name)) refuse(`“${name}” is not a name a script can use`);
  if (syntax === 'powershell') return `Ninja-Property-Get ${name}`;
  if (syntax === 'bash') return `"\${NINJA_DATA_PATH:-/opt/NinjaRMMAgent/programdata}/ninjarmm-cli" get ${name}`;
  return refuse('Only PowerShell and Bash can read a field of NinjaOne');
}
/** The value as this language writes it in code, quotes included. */
export function literal(syntax: Syntax, v: Value): string {
  if (v.read) {
    const get = reading(syntax, v.read), login = v.type === 'login';
    if (syntax === 'bash') return `${login ? `'${shSingle(v.user ?? '')}:'` : ''}"$(${get})"`;
    return login ? `(New-Object System.Management.Automation.PSCredential('${psSingle(v.user ?? '')}', (ConvertTo-SecureString (${get}) -AsPlainText -Force)))` : `(${get})`;
  }
  check(syntax, v);
  const on = v.text === 'true', bare = v.type === 'switch' || v.type === 'number';
  switch (syntax) {
    case 'powershell': return v.type === 'switch' ? (on ? '$true' : '$false') : v.type === 'number' ? v.text : v.type === 'login' ? credential(v) : `'${psSingle(v.text)}'`;
    case 'bash': return bare ? v.text : `'${shSingle(both(v))}'`;
    case 'python': return v.type === 'switch' ? (on ? 'True' : 'False') : v.type === 'number' ? v.text : JSON.stringify(both(v));
    case 'json': return bare ? v.text : JSON.stringify(both(v));
    case 'batch': return v.type === 'switch' ? (on ? '1' : '0') : /^[\w .:\\/@-]*$/.test(batchText(both(v))) ? both(v) : refuse('Put it between quotes, like set "X={{…}}", so that signs such as & do no harm');
    default: return both(v);
  }
}

type Place = { t: 'code'; depth: number; close?: boolean } | { t: 'sq' | 'dq' | 'hsq' | 'hdq' | 'ansi' | 'tick' | 'brace' } | { t: 'sum'; depth: number } | { t: 'note'; end: string } | { t: 'here'; tag: string; raw: boolean } | { t: 'py'; q: string; raw: boolean; f: boolean; b: boolean };

/** The value as it has to stand in `p`, the innermost place around the blank. */
function written(syntax: Syntax, p: Place, v: Value, before: string, body: string): string {
  const dull = p.t === 'sq' || p.t === 'hsq' || p.t === 'ansi' || (p.t === 'here' && p.raw);
  if (!dull && /[$`]$/.test(before) && (syntax === 'powershell' || syntax === 'bash')) refuse('Take the sign before it away');
  if (p.t === 'code') return literal(syntax, v);
  if (v.read) {
    if (v.type === 'login') refuse('Put it into a variable first, and use that here');
    if ((syntax === 'powershell' && (p.t === 'dq' || p.t === 'hdq')) || (syntax === 'bash' && (p.t === 'dq' || (p.t === 'here' && !p.raw)))) return `$(${reading(syntax, v.read)})`;
    refuse(dull ? 'Use double quotes here, or none. Between single quotes NinjaOne cannot fill it in' : 'Put it into a variable first, and use that here');
  }
  check(syntax, v);
  if (v.type === 'login' && syntax === 'powershell') refuse('A login becomes a credential, which cannot stand between quotes');
  const s = both(v), ends = (q: string) => new RegExp(`\\n[${q}]@`).test((/(^|\n)$/.test(before) ? '\n' : '') + s);
  switch (p.t) {
    case 'sq': return syntax === 'powershell' ? psSingle(s) : shSingle(s);
    case 'dq':
      if (syntax === 'powershell') return psDouble(s);
      if (syntax === 'json') return JSON.stringify(s).slice(1, -1);
      if (syntax !== 'batch') return s.replace(/[\\"$`]/g, (x) => `\\${x}`);
      return /!/.test(s) && /enabledelayedexpansion/i.test(body) ? refuse('An exclamation mark does not survive delayed expansion') : batchText(s);
    case 'hsq': return ends(SQ) ? refuse('The value would end the text around it') : s;
    case 'hdq': return ends(DQ) ? refuse('The value would end the text around it') : s.replace(/[`$]/g, (x) => `\`${x}`);
    case 'ansi': return s.replace(/[\\']/g, (x) => `\\${x}`);
    case 'here': return s.split('\n').some((l) => l.replace(/^\t+/, '') === p.tag) ? refuse('The value would end the text around it') : p.raw ? s : s.replace(/[\\$`]/g, (x) => `\\${x}`);
    case 'py': {
      if (p.b && /[^\x20-\x7e]/.test(s)) refuse('Bytes hold plain letters only');
      if (p.raw && /[\\'"\r\n]/.test(s)) refuse('Take the r before the quotes away');
      const t = p.raw ? s : pyInner(s);
      return p.f ? t.replace(/[{}]/g, (x) => x + x) : t;
    }
    case 'sum': return isNumber(s) ? s : refuse('Only a number can stand in a calculation');
    default: return refuse('Put it into a variable first, and use that here');
  }
}

export function insertValues(body: string, syntax: Syntax, values: Map<string, Value>): { body: string; used: Set<string>; problems: Problem[] } {
  const used = new Set<string>(), problems: Problem[] = [], stack: Place[] = [{ t: 'code', depth: 0 }], blank = new RegExp(BLANK.source, 'y');
  let out = '', i = 0, waiting: { tag: string; raw: boolean }[] = [];
  const lineOf = (n: number) => body.slice(0, n).split('\n').length, at = (s: string) => body.startsWith(s, i), take = (n: number) => { out += body.slice(i, i + n); i += n; };
  const push = (p: Place, n: number) => { stack.push(p); take(n); }, pop = (n: number) => { if (stack.length > 1) stack.pop(); take(n); };
  const sticky = (re: RegExp) => { const r = new RegExp(re.source, `y${re.flags}`); r.lastIndex = i; return r.exec(body); };
  const round = (p: { t: 'code'; depth: number; close?: boolean }, c: string) => { if (c === '(') p.depth++; else if (!p.depth && p.close) return pop(1); else p.depth = Math.max(0, p.depth - 1); take(1); };
  const heredoc = () => { const w = waiting.shift(); if (w) stack.push({ t: 'here', ...w }); };

  while (i < body.length) {
    const p = stack[stack.length - 1]!, c = body[i]!, d = body[i + 1] ?? '', prev = i ? body[i - 1]! : '\n';
    if (c === '{' && d === '{') {
      blank.lastIndex = i;
      const m = blank.exec(body), name = m?.[1]!.toLowerCase(), v = name ? values.get(name) : undefined;
      if (m && v) {
        used.add(name!);
        if (p.t !== 'note') { // in a comment the blank stays, so that nothing secret ends up there
          try { out += written(syntax, p, v, body.slice(Math.max(0, i - 200), i), body); i += m[0].length; continue; } catch (e) { if (!(e instanceof Refused)) throw e; problems.push({ line: lineOf(i), name: m[1]!, what: e.message }); }
        }
        take(m[0].length); continue;
      }
    }
    if (p.t === 'note') { if (at(p.end)) pop(p.end === '\n' ? 0 : p.end.length); else take(1); continue; }
    if (syntax === 'powershell') {
      const s = SQ.includes(c), q = DQ.includes(c), again = d !== '' && (p.t === 'sq' ? SQ : DQ).includes(d);
      if (p.t === 'code') {
        const here = c === '@' && sticky(new RegExp(`@([${SQ}${DQ}])[ \\t]*\\n`));
        if (here) push({ t: SQ.includes(here[1]!) ? 'hsq' : 'hdq' }, here[0].length);
        else if (at('<#')) push({ t: 'note', end: '#>' }, 2);
        else if (c === '#' && /[\s;(){}|,&]/.test(prev)) push({ t: 'note', end: '\n' }, 1);
        else if (s) push({ t: 'sq' }, 1); else if (q) push({ t: 'dq' }, 1); else if (c === '`') take(2); else if (c === '(' || c === ')') round(p, c); else take(1);
      } else if (p.t === 'sq') { if (!s) take(1); else if (again) take(2); else pop(1); } else if (p.t === 'hsq') { if (prev === '\n' && s && d === '@') pop(2); else take(1); } else if (c === '`') take(2); else if (at('$(')) push({ t: 'code', depth: 0, close: true }, 2);
      else if (p.t === 'hdq') { if (prev === '\n' && q && d === '@') pop(2); else take(1); } else if (!q) take(1); else if (again) take(2); else pop(1);
    } else if (syntax === 'bash') {
      const opens = (): boolean => { if (at('$((')) push({ t: 'sum', depth: 2 }, 3); else if (at('$(')) push({ t: 'code', depth: 0, close: true }, 2); else if (at('${')) push({ t: 'brace' }, 2); else if (c === '`') push({ t: 'tick' }, 1); else return false; return true; };
      if (p.t === 'code') {
        const here = at('<<') && !at('<<<') && sticky(/<<-?[ \t]*(['"\\]?)([\w.-]+)['"]?/);
        if (c === '\\') take(2); else if (at("$'")) push({ t: 'ansi' }, 2); else if (opens()) continue;
        else if (at('<<<')) take(3); else if (here) { waiting.push({ tag: here[2]!, raw: here[1] !== '' }); take(here[0].length); }
        else if (c === "'") push({ t: 'sq' }, 1); else if (c === '"') push({ t: 'dq' }, 1); else if (c === '#' && /[\s;&|()]/.test(prev)) push({ t: 'note', end: '\n' }, 1);
        else if (at('((')) push({ t: 'sum', depth: 2 }, 2); else if (c === '\n') { take(1); heredoc(); } else if (c === '(' || c === ')') round(p, c); else take(1);
      } else if (p.t === 'here') {
        const line = prev === '\n' ? sticky(/\t*([^\n]*)/) : null;
        if (line && line[1] === p.tag) { take(line[0].length); stack.pop(); if (waiting.length) { take(1); heredoc(); } } else if (!p.raw && c === '\\') take(2); else if (p.raw || !opens()) take(1);
      } else if (p.t === 'sq') { if (c === "'") pop(1); else take(1); }
      else if (c === '\\') take(2);
      else if (p.t === 'ansi') { if (c === "'") pop(1); else take(1); } else if (p.t === 'dq') { if (c === '"') pop(1); else if (!opens()) take(1); } else if (p.t === 'tick') { if (c === '`') pop(1); else take(1); }
      else if (p.t === 'brace') { if (c === '}') pop(1); else if (at('${')) push({ t: 'brace' }, 2); else take(1); }
      else if (p.t === 'sum') { if (c === '(') p.depth++; else if (c === ')' && --p.depth === 0) { pop(1); continue; } take(1); } else take(1);
    } else if (syntax === 'python') {
      if (p.t === 'code') {
        const m = /['"]/.test(c) || !/\w/.test(prev) ? sticky(/([rRbBuUfF]{0,2})('''|"""|'|")/) : null;
        if (m) push({ t: 'py', q: m[2]!, raw: /r/i.test(m[1]!), f: /f/i.test(m[1]!), b: /b/i.test(m[1]!) }, m[0].length); else if (c === '#') push({ t: 'note', end: '\n' }, 1); else take(1);
      } else if (p.t === 'py') { if (c === '\\') take(2); else if (at(p.q)) pop(p.q.length); else if (c === '\n' && p.q.length === 1) pop(1); else if (p.f && at('{{')) take(2); else if (p.f && c === '{') push({ t: 'brace' }, 1); else take(1); } else if (c === '}') pop(1); else take(1);
    } else if (syntax === 'batch') {
      if (p.t === 'code' && prev === '\n' && sticky(/[ \t@]*(?:rem\b|::)/i)) push({ t: 'note', end: '\n' }, 1); else if (c === '"') { if (p.t === 'dq') pop(1); else push({ t: 'dq' }, 1); } else if (c === '\n' && p.t === 'dq') pop(1); else take(1);
    } else if (syntax === 'json') { if (c === '"') { if (p.t === 'dq') pop(1); else push({ t: 'dq' }, 1); } else take(p.t === 'dq' && c === '\\' ? 2 : 1); } else take(1);
  }
  // A blank that was stepped over, for example behind a backslash.
  for (const m of body.matchAll(BLANK)) { const name = m[1]!.toLowerCase(); if (values.has(name) && !used.has(name)) { used.add(name); problems.push({ line: lineOf(m.index), name: m[1]!, what: 'Take the sign before it away' }); } }
  return { body: out, used, problems };
}

/** How to start the script with the values it takes from outside. */
export function commandLine(syntax: Syntax, file: string, body: string, values: { name: string; value: Value }[]): string {
  const plain = /^[\w.-]+$/.test(file), field = values.find((x) => x.value.read);
  if (field) refuse(`Write {{${field.name}}} in the script, where it is needed. NinjaOne cannot read a field for a parameter`);
  // A script of NinjaOne reads its variables as $env:name; everything in there is text.
  const around = (name: string) => syntax === 'powershell' && new RegExp(`\\$(?:env:${name}\\b|\\{env:${name}\\})`, 'i').test(body) && !new RegExp(`\\$${name}\\b`, 'i').test(body);
  const before = values.filter((x) => around(x.name)).map(({ name, value: v }) => { check(syntax, v); return `$env:${name} = '${psSingle(both(v))}'; `; }).join('');
  if (syntax === 'powershell') return before + [plain ? `.\\${file}` : `& '.\\${psSingle(file)}'`, ...values.filter((x) => !around(x.name)).map(({ name, value: v }) => {
    if (v.type === 'switch') return v.text === 'true' ? `-${name}` : '';
    const securely = new RegExp(`\\[(?:[\\w.]+\\.)?securestring\\]\\s*\\$${name}\\b`, 'i').test(body);
    return `-${name} ${securely && v.type !== 'login' ? secure(v.text) : literal(syntax, v)}`;
  })].filter(Boolean).join(' ');
  const quoted = (v: Value) => { check(syntax, v); return `'${shSingle(both(v))}'`; };
  if (syntax === 'bash') return [...values.map(({ name, value }) => `${name.replace(/-/g, '_')}=${literal('bash', value)}`), plain ? `./${file}` : `'./${shSingle(file)}'`].join(' ');
  if (syntax === 'python') return ['python3', plain ? file : `'${shSingle(file)}'`, ...values.map(({ name, value: v }) => (v.type === 'switch' ? (v.text === 'true' ? `--${name}` : '') : `--${name} ${quoted(v)}`))].filter(Boolean).join(' ');
  if (syntax === 'batch') return [plain ? file : `"${file}"`, ...values.map(({ value }) => (value.type === 'switch' ? (value.text === 'true' ? '1' : '0') : `"${batchText(both(value))}"`))].join(' ');
  return '';
}
