import { describe, expect, it } from 'vitest';
import { addressParts } from '../lib/address.js';

describe('an address written as one text', () => {
  it.each([
    ['12 Main St, Austin, TX 78701', ['12 Main St', '', 'Austin', 'TX', '78701', '']],
    ['12 Main St\nSuite 4, Floor 2\nFort Worth, Texas 76102-1234\nUnited States', ['12 Main St', 'Suite 4, Floor 2', 'Fort Worth', 'Texas', '76102-1234', 'United States']],
    ['1 Broadway, New York NY 10004', ['1 Broadway', '', 'New York', 'NY', '10004', '']],
    ['5 Elm Rd, Waco, TX, 76701, US', ['5 Elm Rd', '', 'Waco', 'TX', '76701', 'United States']],
    // What cannot be told apart for certain stays together.
    ['12 Main St Austin TX 78701', ['12 Main St Austin TX 78701', '', '', '', '', '']],
    ['120 Main St. Austin, TX 78701', ['120 Main St. Austin, TX 78701', '', '', '', '', '']],
    ['Suite 4, 120 Main St. Austin TX 78701', ['Suite 4, 120 Main St. Austin TX 78701', '', '', '', '', '']],
    ['12 Main St, Suite 4, Fort Worth 76102', ['12 Main St, Suite 4, Fort Worth 76102', '', '', '', '', '']],
    ['Hauptstr. 5\n10115 Berlin', ['Hauptstr. 5, 10115 Berlin', '', '', '', '', '']],
    ['Austin, TX 78701', ['', '', 'Austin', 'TX', '78701', '']],
    ['  ', ['', '', '', '', '', '']],
  ])('%j', (from, to) => {
    const a = addressParts(from);
    expect([a.line1, a.line2, a.city, a.state, a.zip, a.country]).toEqual(to);
  });
});
