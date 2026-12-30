/* The invitation: the dark arch, one button, and what somebody finds in Atlas. The pictures travel inside the mail,
   because a mailbox often cannot reach Atlas. Tables and inline styles, because mail programs understand little else. */
import { readFileSync } from 'node:fs';
import type { Picture } from './smtp.js';

export interface Invitation { name: string; by: string; email: string }
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const file = (name: string): Picture => ({ cid: name, type: name.endsWith('.jpg') ? 'image/jpeg' : 'image/png', data: readFileSync(new URL(`./img/${name}`, import.meta.url)) });

const HEAD = "font-family:Montserrat,'Segoe UI',Arial,sans-serif;font-weight:600", TEXT = "font-family:'Noto Sans','Segoe UI',Arial,sans-serif";
const TABLE = 'role="presentation" cellpadding="0" cellspacing="0" border="0"';
const FINDS: [picture: string, title: string, text: string][] = [
  ['devices.png', 'Devices', 'Computers, printers, phones and network equipment.'],
  ['passwords.png', 'Passwords', 'The ones shared with you, next to the thing they open.'],
  ['processes.png', 'How things are done', 'Processes and notes, with a search that covers all of it.'],
];

export function invitation(instance: string, to: Invitation, action: { label: string; url: string }, atlasLogo: boolean): { html: string; images: Picture[] } {
  const url = esc(action.url), dark = 'bgcolor="#08090b"';
  const finds = FINDS.map(([picture, title, text], i) => {
    const gap = i < FINDS.length - 1 ? 20 : 0;
    return `<tr><td width="64" valign="top" style="padding:0 16px ${gap}px 0"><img src="cid:${picture}" width="64" height="64" alt="" style="display:block;border:0"></td><td valign="top" style="padding:0 0 ${gap}px;${TEXT};font-size:16px;line-height:23px;color:#586273"><strong style="color:#2c3442;font-weight:600">${title}</strong><br>${text}</td></tr>`;
  }).join('');
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>@media (max-width:520px){.pad{padding-left:22px!important;padding-right:22px!important}.big{font-size:42px!important;line-height:46px!important}}</style></head><body style="margin:0;padding:0;background:#eceef2">
<div style="display:none;max-height:0;overflow:hidden">Set up your sign-in to get started.</div>
<table ${TABLE} width="100%" bgcolor="#eceef2"><tr><td align="center" style="padding:32px 12px">
<table ${TABLE} width="600" style="width:100%;max-width:600px;background:#ffffff;border-radius:16px;border-collapse:separate;overflow:hidden">
<tr><td align="center" ${dark} style="padding:30px 24px 0;${HEAD};font-size:22px;line-height:28px;color:#ffffff">${atlasLogo ? '<img src="cid:logo.png" width="150" alt="Atlas by Ariat Systems" style="display:block;width:150px;height:auto;border:0">' : esc(instance)}</td></tr>
<tr><td ${dark} style="padding:0;line-height:0"><img src="cid:arch.jpg" width="600" alt="" style="display:block;width:100%;height:auto;border:0"></td></tr>
<tr><td class="pad" align="center" ${dark} style="padding:0 40px 48px;text-align:center">
<h1 class="big" style="margin:0 0 18px;${HEAD};font-size:60px;line-height:62px;letter-spacing:-.03em;color:#ffffff">You&#39;re invited<br>to ${esc(instance)}</h1>
<p style="margin:0 auto 30px;max-width:440px;${TEXT};font-size:18px;line-height:28px;color:#c9ccd1">Hi ${esc(to.name)},<br>${esc(to.by)} invited you to ${esc(instance)}, where your team keeps its documentation.</p>
<table ${TABLE} align="center" style="margin:0 auto"><tr><td bgcolor="#f08a24" style="border-radius:12px"><a href="${url}" style="display:inline-block;padding:21px 44px;border-radius:12px;background:#f08a24;${HEAD};font-size:20px;line-height:24px;color:#1a1005;text-decoration:none">${esc(action.label)}</a></td></tr></table>
<p style="margin:18px 0 0;${TEXT};font-size:15px;line-height:22px;color:#a4a8ae">It works for 7 days. Your sign-in is <span style="color:#a4a8ae">${esc(to.email)}</span>.</p>
</td></tr>
<tr><td class="pad" style="padding:40px 40px 38px"><p style="margin:0 0 18px;${HEAD};font-size:24px;line-height:30px;letter-spacing:-.01em;color:#2c3442">What you&#39;ll find there</p><table ${TABLE} width="100%">${finds}</table></td></tr>
<tr><td class="pad" bgcolor="#f6f6f8" style="padding:22px 40px 26px;border-top:1px solid #e3e6ec;${TEXT};font-size:14px;line-height:21px;color:#586273">Button not working? Paste this into your browser:<br><a href="${url}" style="color:#1b5f9e;word-break:break-all">${url}</a></td></tr>
</table>
<p style="margin:20px auto 0;max-width:520px;${TEXT};font-size:14px;line-height:21px;color:#586273">You got this because ${esc(to.by)} entered your address. If you weren&#39;t expecting it, you can ignore it.</p>
</td></tr></table></body></html>`;
  return { html, images: [...(atlasLogo ? ['logo.png'] : []), 'arch.jpg', ...FINDS.map((f) => f[0])].map(file) };
}
