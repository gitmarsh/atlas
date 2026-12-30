/* An address that a provider keeps as one text ("12 Main St, Suite 4, Austin, TX 78701"), in parts. Only the American form is
   told apart, and only when it is certain; anything else stays together in the first line. */
export interface Address { line1: string; line2: string; city: string; state: string; zip: string; country: string }

const USA = /^(usa?|u\.s\.(a\.)?|united states( of america)?)$/i;
const CODES = 'AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY PR VI GU'.split(' ');
const NAMES = 'Alabama|Alaska|Arizona|Arkansas|California|Colorado|Connecticut|Delaware|District of Columbia|Florida|Georgia|Hawaii|Idaho|Illinois|Indiana|Iowa|Kansas|Kentucky|Louisiana|Maine|Maryland|Massachusetts|Michigan|Minnesota|Mississippi|Missouri|Montana|Nebraska|Nevada|New Hampshire|New Jersey|New Mexico|New York|North Carolina|North Dakota|Ohio|Oklahoma|Oregon|Pennsylvania|Rhode Island|South Carolina|South Dakota|Tennessee|Texas|Utah|Vermont|Virginia|Washington|West Virginia|Wisconsin|Wyoming'.toLowerCase().split('|');
const isState = (s: string) => CODES.includes(s.toUpperCase()) || NAMES.includes(s.toLowerCase());

export function addressParts(text: string): Address {
  const all = text.split(/[\n,]+/).map((p) => p.replace(/\s+/g, ' ').trim()).filter(Boolean), whole: Address = { line1: all.join(', '), line2: '', city: '', state: '', zip: '', country: '' };
  const parts = [...all], country = parts.length && USA.test(parts[parts.length - 1]!) ? 'United States' : '';
  if (country) parts.pop();
  let last = parts.pop() ?? '';
  if (/^\d{5}(-\d{4})?$/.test(last)) last = `${parts.pop() ?? ''} ${last}`;
  const m = /^(.+) (\d{5}(?:-\d{4})?)$/.exec(last);
  if (!m) return whole;
  // "TX 78701" after the city, or "Austin TX 78701" in one go: then only with the two letters, and with the street before it.
  let state = m[1]!, city = '';
  if (isState(state)) city = parts.pop() ?? '';
  else {
    const at = state.lastIndexOf(' ');
    if (at < 0 || !parts.length || !CODES.includes(state.slice(at + 1))) return whole;
    city = state.slice(0, at); state = state.slice(at + 1);
  }
  // A number in it means that the street is still in front of the city, with nothing to tell where it ends.
  if (!city || /\d/.test(city)) return whole;
  return { line1: parts[0] ?? '', line2: parts.slice(1).join(', '), city, state, zip: m[2]!, country };
}
