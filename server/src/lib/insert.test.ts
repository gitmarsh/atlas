import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';
import { commandLine, insertValues, type Syntax, type Value } from './insert.js';

const put = (body: string, syntax: Syntax, values: Record<string, string | Value>) => insertValues(body, syntax, new Map(Object.entries(values).map(([k, v]) => [k.toLowerCase(), typeof v === 'string' ? { text: v, type: 'text' as const } : v])));
/** Values that break out wherever quoting is wrong. */
const NASTY = ["it's", 'say "hi"', '$(touch /tmp/x)', '`id`', '$HOME', '${HOME}', 'a\\', '\\', "'; exit 9; '", '"; exit 9; "', '%PATH%', '{x}', '{{X}}', 'tab\there', 'two\nlines', '!!', '# no note', 'ü€😀', "\\'", '\\"', "a''b", '*', '~', '-n', '$$', "'\"'\"'", '\u201cq\u201d \u2019s'];

it('a value stays a value in Bash, whatever is around it', () => {
  const show = (what: string) => `printf '%s\\0' ${what}\n`;
  const body = [show('{{X}}'), show('"{{X}}"'), show("'{{X}}'"), show("$'{{X}}'"), show('"a$(printf %s "{{X}}")b"'), show('pre{{X}}post'), 'Y={{X}}\n' + show('"$Y"'), 'cat <<EOF2\n>{{X}}<\nEOF2\nprintf "\\0"\n', "cat <<'EOF2'\n>{{X}}<\nEOF2\nprintf '\\0'\n", '# {{X}}\n', show('"${HOME:+ok}" # {{X}} "'), show('"{{X}}"')].join('');
  for (const x of NASTY) {
    const r = put(body, 'bash', { X: x }); expect(r.problems, x).toEqual([]);
    const got = execFileSync('bash', ['-c', r.body], { encoding: 'utf8' }).split('\0');
    expect(got, x).toEqual([x, x, x, x, `a${x.replace(/\n+$/, '')}b`, `pre${x}post`, x, `>${x}<\n`, `>${x}<\n`, 'ok', x, '']);
  }
});

it('and in Python', () => {
  const body = ['import sys', 'out = lambda s: sys.stdout.buffer.write(s.encode() + b"\\0")', 'out({{X}})', 'out("{{X}}")', "out('{{X}}')", 'out("""a {{X}} b""")', 'z = 1', 'out(f"{z}{{X}}{{{z}}}")', '# {{X}}', "out(\"it's {{X}}\")", ''].join('\n');
  for (const x of NASTY) {
    const r = put(body, 'python', { X: x }); expect(r.problems, x).toEqual([]);
    expect(execFileSync('python3', ['-I', '-c', r.body], { encoding: 'utf8' }).split('\0'), x).toEqual([x, x, x, `a ${x} b`, `1${x}{1}`, `it's ${x}`, '']);
  }
});

it('writes PowerShell with the quotes it needs', () => {
  const p = (body: string, x: string) => { const r = put(body, 'powershell', { X: x }); return r.problems.length ? r.problems[0]!.what : r.body; };
  expect(p('$a = {{X}}', "it's \u2019x")).toBe("$a = 'it''s \u2019\u2019x'");
  expect(p('$a = "\\\\{{X}}\\c$"', '$(calc) `"\u201d')).toBe('$a = "\\\\`$(calc) ``""\u201d\u201d\\c$"');
  expect(p("$a = 'a{{X}}b' # {{X}}", "'")).toBe("$a = 'a''b' # {{X}}".replace("''", "''''").replace("a''''b", "a''b"));
  expect(p('"$(Get-Item "{{X}}")" + {{X}}', 'a"b')).toBe('"$(Get-Item "a""b")" + \'a"b\'');
  expect(p("$t = @'\nx {{X}}\n'@\n$b = {{X}}", "it's $x")).toBe("$t = @'\nx it's $x\n'@\n$b = 'it''s $x'");
  expect(p('$t = @"\n{{X}}\n"@', '$x `n "q"')).toBe('$t = @"\n`$x ``n "q"\n"@');
  expect(p("$t = @'\n{{X}}\n'@", "'@; calc")).toMatch(/end the text/);
  expect(p('"${{X}}"', 'x')).toMatch(/sign before/);
  expect(p('<# "{{X}} #> {{X}}', 'x')).toBe("<# \"{{X}} #> 'x'");
  expect(put('Connect {{L}}; if ({{S}}) { {{N}} }', 'powershell', { L: { text: "p'w", type: 'login', user: 'ad\\me' }, S: { text: 'true', type: 'switch' }, N: { text: '5', type: 'number' } }).body)
    .toBe("Connect (New-Object System.Management.Automation.PSCredential('ad\\me', (ConvertTo-SecureString 'p''w' -AsPlainText -Force))); if ($true) { 5 }");
});

it('refuses places where no value is safe, and says what to do', () => {
  const why = (syntax: Syntax, body: string, x: string) => put(body, syntax, { X: x }).problems.map((p) => p.what).join();
  expect(why('bash', 'echo "${Y:-{{X}}}"', 'a')).toMatch(/variable first/); expect(why('bash', 'echo `ls {{X}}`', 'a')).toMatch(/variable first/);
  expect(why('bash', 'echo $(( {{X}} + 1 ))', 'a[$(id)]')).toMatch(/Only a number/); expect(why('bash', 'echo $(( {{X}} + 1 ))', '4')).toBe('');
  expect(why('bash', 'cat <<E\n{{X}}\nE', 'a\nE\nid')).toMatch(/end the text/); expect(why('bash', 'echo \\{{X}}', 'a')).toMatch(/sign before/);
  expect(why('python', 'x = r"{{X}}"', 'a"b')).toMatch(/Take the r/);
  expect(why('batch', 'set X={{X}}', 'a & calc')).toMatch(/between quotes/); expect(why('batch', 'set "X={{X}}"', 'a"b')).toMatch(/cannot hold/);
  expect(put('set "X={{X}}"\r\nrem {{X}}\n', 'batch', { X: '50% & more' }).body).toBe('set "X=50%% & more"\r\nrem {{X}}\n');
  expect(put('{"a": "{{X}}", "b": {{X}}}', 'json', { X: 'q"\\' }).body).toBe('{"a": "q\\"\\\\", "b": "q\\"\\\\"}');
  expect(put('Hello {{ x }}, {{other}}', 'text', { X: "$'s" }).body).toBe("Hello $'s, {{other}}");
});

it('writes the command with the values that are not in the text', () => {
  const v = (text: string, type: Value['type'] = 'text'): Value => ({ text, type });
  expect(commandLine('powershell', 'Map drives.ps1', 'param([string]$Server, [SecureString] $Key, [switch]$All)', [{ name: 'Server', value: v("FS'01") }, { name: 'Key', value: v('s') }, { name: 'All', value: v('true', 'switch') }, { name: 'Not', value: v('false', 'switch') }]))
    .toBe("& '.\\Map drives.ps1' -Server 'FS''01' -Key (ConvertTo-SecureString 's' -AsPlainText -Force) -All");
  expect(execFileSync('bash', ['-c', commandLine('bash', 'x', '', [{ name: 'MY-NAME', value: v("a'; id") }]).replace('./x', "bash -c 'printf %s \"$MY_NAME\"'")], { encoding: 'utf8' })).toBe("a'; id");
  // What a script reads as a variable of its surroundings, as those of NinjaOne do, is set before it.
  expect(commandLine('powershell', 'x.ps1', 'param($Mode)\nif ($env:forceIt -eq "true") { $Env:userName }', [{ name: 'userName', value: v("O'Hara") }, { name: 'forceIt', value: v('true', 'switch') }, { name: 'days', value: v('3', 'number') }, { name: 'Mode', value: v('a') }]))
    .toBe("$env:userName = 'O''Hara'; $env:forceIt = 'true'; .\\x.ps1 -days 3 -Mode 'a'");
  expect(commandLine('python', 'x.py', '', [{ name: 'dry-run', value: v('true', 'switch') }, { name: 'to', value: v('a b') }])).toBe("python3 x.py --dry-run --to 'a b'");
});
