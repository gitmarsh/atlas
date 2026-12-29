import { ConnectError, type Adapter } from '../types.js';
import bitwarden from './bitwarden.js';
import cipp from './cipp.js';
import datto from './datto-bcdr.js';
import meraki from './meraki.js';
import m365 from './microsoft-365.js';
import azure from './azure.js';
import ninja from './ninjaone.js';
import pax8 from './pax8.js';
import slide from './slide-bcdr.js';
import tempstick from './tempstick.js';

export const ADAPTERS: Record<string, Adapter> = {
  'bitwarden': bitwarden,
  'cipp': cipp,
  'datto-bcdr': datto,
  'meraki': meraki,
  'microsoft-365': m365,
  'azure': azure,
  'ninjaone': ninja,
  'pax8': pax8,
  'slide-bcdr': slide,
  'tempstick': tempstick,
};

export function adapterFor(code: string): Adapter {
  const a = ADAPTERS[code];
  if (!a) throw new ConnectError(`No adapter for provider "${code}"`);
  return a;
}
