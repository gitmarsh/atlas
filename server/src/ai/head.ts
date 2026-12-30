/* The head of SKILL.md and agent files: YAML between two --- lines. Only what these files use is understood; every
   other line is kept as it is, so that nothing gets lost between import and download. */
export interface Head { fields: Map<string, string>; body: string }

export function readHead(text: string): Head | null {
  const m = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/.exec(text);
  if (!m) return null;
  const fields = new Map<string, string>();
  let key = '';
  for (const l of m[1]!.split(/\r?\n/)) {
    const k = /^([\w-]+):(?:[ \t]+(.*)|)$/.exec(l);
    if (k) { key = k[1]!; fields.set(key, k[2] ?? ''); } else if (key) fields.set(key, `${fields.get(key)}\n${l}`);
  }
  return { fields, body: m[2]!.replace(/^\s*\n/, '').trimEnd() };
}

/** One value, whichever way it is quoted or folded. */
export function scalar(raw = ''): string {
  const t = raw.trim(), block = /^([|>])[+-]?\d?[ \t]*(?:#.*)?\n([\s\S]*)$/.exec(t);
  if (block) {
    const lines = block[2]!.split('\n'), pad = Math.min(...lines.filter((l) => l.trim()).map((l) => /^ */.exec(l)![0].length)), flat = lines.map((l) => l.slice(pad));
    return (block[1] === '|' ? flat.join('\n') : flat.join('\n').replace(/([^\n])\n(?=[^\n])/g, '$1 ')).trim();
  }
  if (t.startsWith('"')) { try { return String(JSON.parse(t.replace(/\n\s*/g, ' '))); } catch { return t.slice(1).replace(/"\s*$/, ''); } }
  if (t.startsWith("'")) return t.slice(1).replace(/'\s*$/, '').replace(/''/g, "'").replace(/\n\s*/g, ' ');
  return t.replace(/\s+#.*$/gm, '').replace(/\n\s*/g, ' ').trim();
}
/** [a, b], lines with -, or a, b. Null when it holds more than words. */
export function list(raw = ''): string[] | null {
  const t = raw.trim();
  if (/^-\s/m.test(t)) { const l = t.split('\n').filter((x) => x.trim() && !/^\s*#/.test(x)); return l.every((x) => /^\s*-\s+[^:{[]+$/.test(x)) ? l.map((x) => scalar(x.replace(/^\s*-\s+/, ''))) : null; }
  const inner = t.replace(/^\[|\]$/g, '');
  // A comma inside brackets belongs to the word, as in Bash(git add *, git commit *).
  return inner.split(/,(?![^(]*\))/).map((x) => scalar(x)).filter(Boolean);
}
export const quoted = (s: string) => (/^[A-Za-z][\w ./()-]*$/.test(s) && s === s.trim() && !/^(true|false|yes|no|on|off|null)$/i.test(s) ? s : JSON.stringify(s));
export const writeHead = (lines: (string | false | '' | undefined)[], body: string) => `---\n${lines.filter(Boolean).join('\n')}\n---\n\n${body.trim()}\n`;
