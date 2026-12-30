/* The clock behind mails, alerts, workflows and website checks. Each job waits for its own last round, so a slow
   website never holds up a mail. */
import type { DB } from '../db.js';
import { backupIfDue } from '../backup/backup.js';
import { flushMail } from '../mail/mailer.js';
import { findWebsites } from './find-websites.js';
import { checkDueDomains, checkDueSites } from './monitor.js';
import { runRules } from './rules.js';

export function startAutomation(db: DB): NodeJS.Timeout[] {
  const every = (seconds: number, name: string, job: () => Promise<unknown>) => {
    let busy = false;
    return setInterval(() => {
      if (busy) return;
      busy = true;
      void job().catch((e) => console.error(`${name}:`, e instanceof Error ? e.message : e)).finally(() => { busy = false; });
    }, seconds * 1000).unref();
  };
  return [every(10, 'Rules', async () => { await runRules(db); await flushMail(db); }), every(20, 'Monitoring', () => checkDueSites(db)), every(30, 'Domains', () => checkDueDomains(db)), every(60, 'Finding websites', () => findWebsites(db, undefined, { scheduled: true })), every(60, 'Backup', () => backupIfDue(db))];
}
