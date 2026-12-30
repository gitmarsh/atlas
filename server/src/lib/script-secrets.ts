/* Finds what looks like a password, key or token written into a script. Used to warn about it, and to hide it from an AI
   provider: the model sees a stand-in, and the real value goes back into the script it returns. It is a guess: it is
   meant to catch the usual ways, not every way. */
export interface Secret { start: number; end: number; line: number; what: string }

const WORD = '(?:pass(?:word|wd|phrase)?|pwd|secret|token|api[_-]?key|access[_-]?key|client[_-]?secret|connection[_-]?string)';
/** $SecretName and token_url hold no secret. */
const REST = '(?!\\w*(?:name|id|path|ur[il]|file|length|policy|expir\\w*|age|type|scope|endpoint)\\b)\\w*';
const Q = `(["'])`, VALUE = `([^"'\\n]{4,})`;
/** Each pattern has the value in the group `at`. */
const PATTERNS: { re: RegExp; at: number; what: string }[] = [
  { re: /(-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$))/g, at: 1, what: 'a private key' },
  { re: new RegExp(`[\\w$:.-]*${WORD}${REST}["']?\\]?\\s*(?:=|:|=>)\\s*${Q}${VALUE}\\1`, 'gi'), at: 2, what: 'a password or key' }, // $Password = "…", "secret": "…"
  { re: /ConvertTo-SecureString\s+(?:-String\s+)?(["'])([^"'\n]{3,})\1/gi, at: 2, what: 'a password' },
  { re: new RegExp(`(?:^|\\s)-{1,2}${WORD}(?:\\s+|=)${Q}${VALUE}\\1`, 'gim'), at: 2, what: 'a password or key' }, // -Password '…'
  { re: new RegExp(`(?:^|\\s)--${WORD}(?:\\s+|=)([^\\s"'$\`;|()<>-][^\\s"'$\`;|()<>]{3,})`, 'gim'), at: 1, what: 'a password or key' }, // --password=…
  { re: new RegExp(`(?:^|[\\s;])[A-Za-z_]*${WORD}${REST}=([^\\s"'$\`;|()<>%]{4,})`, 'gim'), at: 1, what: 'a password or key' }, // PASSWORD=…
  { re: /:\/\/[^\s:/@"']+:([^\s@/"'$]{3,})@/g, at: 1, what: 'a password in an address' },
  { re: /\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}|xox[abprs]-[\w-]{10,}|AKIA[0-9A-Z]{16}|sk-[\w-]{20,}|eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{5,})/g, at: 1, what: 'an access token' },
];
/** A variable, a call or an obvious blank is not a secret. */
const harmless = (v: string) => /^\s*[$%<({[]/.test(v) || /\$\(|\$\{/.test(v) || /^(\*+|x+|\.+|…+|changeme|password|secret|token|your[ _-].*|HIDDEN_SECRET_\d+)$/i.test(v.trim());

export function findSecrets(text: string): Secret[] {
  const out: Secret[] = [];
  for (const p of PATTERNS) for (const m of text.matchAll(p.re)) {
    const value = m[p.at]!, start = m.index + m[0].lastIndexOf(value);
    if (harmless(value) || out.some((s) => start < s.end && start + value.length > s.start)) continue;
    out.push({ start, end: start + value.length, line: text.slice(0, start).split('\n').length, what: p.what });
  }
  return out.sort((a, b) => a.start - b.start);
}

/** Swaps secrets for stand-ins and back, the same one for the same value throughout a conversation. */
export class Mask {
  private names = new Map<string, string>();
  hide(text: string): string {
    let out = text;
    for (const s of findSecrets(text).reverse()) {
      const value = text.slice(s.start, s.end);
      if (!this.names.has(value)) this.names.set(value, `HIDDEN_SECRET_${this.names.size + 1}`);
      out = out.slice(0, s.start) + this.names.get(value)! + out.slice(s.end);
    }
    // Known values also where nothing around them gives them away.
    for (const [value, name] of this.names) if (value.length >= 6) out = out.split(value).join(name);
    return out;
  }
  show(text: string): string {
    const values = new Map([...this.names].map(([v, n]) => [n, v]));
    return text.replace(/HIDDEN_SECRET_\d+/g, (n) => values.get(n) ?? n);
  }
  get size(): number { return this.names.size; }
}
