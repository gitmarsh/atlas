/* A small stand-in for Hudu with made-up data, in the shapes its API answers with. */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
type Row = Record<string, unknown>;
export interface FakeHudu { url: string; key: string; asked: string[]; most: number; data: Record<string, Row[]>; before: (path: string) => { status: number; headers?: Record<string, string> } | undefined; close: () => void }

export function sample(): Record<string, Row[]> {
  return {
    lists: [{ id: 5, name: 'Office', list_items: [{ id: 51, name: 'North' }, { id: 52, name: 'South' }] }],
    asset_layouts: [{ id: 1, name: 'Printer Fleet', fields: [
      { id: 11, label: 'Hardware', field_type: 'Heading', position: 1 }, { id: 12, label: 'Serial', field_type: 'Text', position: 2, show_in_list: true },
      { id: 13, label: 'PIN', field_type: 'ConfidentialText', position: 3 }, { id: 14, label: 'Office', field_type: 'ListSelect', list_id: 5, position: 4 },
      { id: 15, label: 'Warranty', field_type: 'Date', expiration: true, position: 5 }, { id: 16, label: 'Manual', field_type: 'RichText', position: 6 },
      { id: 17, label: 'Backup printer', field_type: 'AssetTag', position: 7 }, { id: 18, label: 'Old', field_type: 'Text', position: 8, is_destroyed: true },
    ] }],
    companies: [
      { id: 101, name: 'Kestrel Bakery', nickname: 'KB', company_type: 'Client', address_line_1: '1 Mill Lane', city: 'Leeds', phone_number: '555 0100', website: 'https://kestrel.example', notes: '<p>Call <b>first</b></p>', parent_company_id: 102, created_at: '2023-04-05T06:07:08Z', updated_at: '2024-01-01T00:00:00Z' },
      { id: 102, name: 'Kestrel Holding' }, { id: 103, name: 'Closed Shop', archived: true },
    ],
    assets: [
      { id: 201, company_id: 101, asset_layout_id: 1, name: 'Printer', fields: [
        { id: 1, label: 'Serial', value: 'SN-1' }, { id: 2, label: 'PIN', value: '9417-pin' }, { id: 3, label: 'Office', value: '{"list_ids":[52]}' }, { id: 4, label: 'Warranty', value: '2030-02-03' },
        { id: 5, label: 'Manual', value: '<p>See</p><img src="/file/7/panel.png"><img src="https://elsewhere.example/x.png">' }, { id: 6, label: 'Backup printer', value: '[{"id":202,"url":"/a/x","name":"Printer"}]' }] },
      { id: 202, company_id: 101, asset_layout_id: 1, name: 'Printer', fields: [{ id: 1, label: 'Serial', value: 'SN-2' }] },
      { id: 203, company_id: 999, asset_layout_id: 1, name: 'Orphan', fields: [] },
    ],
    asset_passwords: [
      { id: 301, company_id: 101, name: 'Admin', username: 'root', password: 'hunter-1987', url: 'https://hudu.example/passwords/x', login_url: 'https://printer.example/login', otp_secret: 'JBSWY3DPEHPK3PXP', password_folder_name: 'Printers', passwordable_type: 'Asset', passwordable_id: 201, in_portal: true, description: '<p>Ask Kim</p>' },
      { id: 302, company_id: 101, name: 'Admin', username: 'root', password: 'other-2024' },
    ],
    folders: [{ id: 401, name: 'How to', parent_folder_id: null }, { id: 402, name: 'Printing', parent_folder_id: 401 }],
    articles: [{ id: 411, company_id: 101, folder_id: 402, name: 'Clear a jam', content: '<h2>Open the lid</h2><p><img alt="lid" src="/file/7/panel.png"></p><script>alert(1)</script>' }, { id: 412, company_id: null, name: 'House rules', content: '<p>Be kind</p>', archived: true }],
    websites: [{ id: 501, company_id: 101, name: 'https://kestrel.example', notes: 'Shop', paused: true }],
    procedures: [
      { id: 601, company_id: 101, name: 'New starter', description: 'First day', total: 3, procedure_tasks_attributes: [{ id: 1, name: 'Accounts', position: 1 }, { id: 2, name: 'Mailbox', parent_task_id: 1, position: 1 }, { id: 3, name: 'Desk', position: 2 }] },
      { id: 602, company_id: null, name: 'Template', total: 0, procedure_tasks_attributes: [] }, { id: 603, company_id: 101, name: 'New starter', run: true },
    ],
    vlan_zones: [{ id: 701, company_id: 101, name: 'Site', vlan_id_ranges: '10-99' }],
    vlans: [{ id: 711, company_id: 101, name: 'Staff', vlan_id: 20, vlan_zone_id: 701 }],
    networks: [{ id: 722, company_id: 101, name: 'Staff', address: '10.20.1.0/24', ancestry: '721', vlan_id: 711 }, { id: 721, company_id: 101, name: 'All', address: '10.20.0.0/16', ancestry: null }, { id: 723, company_id: 101, name: 'Six', address: 'fd00::/64' }],
    ip_addresses: [{ id: 731, network_id: 722, address: '10.20.1.9', status: 'assigned', fqdn: 'printer.local', asset_id: 201 }],
    rack_storages: [{ id: 801, company_id: 101, name: 'Rack A', height: 12, width: 19 }],
    rack_storage_items: [{ id: 811, rack_storage_id: 801, start_unit: 3, end_unit: 4, asset_id: 201, power_draw: 80 }, { id: 812, rack_storage_id: 801, start_unit: 6, end_unit: 6, reserved_message: 'Spare' }],
    relations: [{ id: 901, fromable_type: 'Asset', fromable_id: 201, toable_type: 'Article', toable_id: 411 }, { id: 902, fromable_type: 'Article', fromable_id: 411, toable_type: 'Asset', toable_id: 201, is_inverse: true }],
    uploads: [{ id: 951, uploadable_type: 'Asset', uploadable_id: 201, name: 'invoice.txt' }],
  };
}

export async function fakeHudu(port = 0): Promise<FakeHudu> {
  let open = 0;
  const me: FakeHudu = { url: '', key: 'fake-key-31415926', asked: [], most: 0, data: sample(), before: () => undefined, close: () => { server.close(); server.closeAllConnections(); } };
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url!, 'http://x'), send = (status: number, body: unknown, headers: Record<string, string> = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(Buffer.isBuffer(body) ? body : JSON.stringify(body)); };
    me.asked.push(url.pathname + url.search); me.most = Math.max(me.most, ++open); res.on('close', () => { open--; });
    setImmediate(() => {
      const first = me.before(url.pathname);
      if (first) return send(first.status, { error: 'no' }, first.headers);
      if (req.headers['x-api-key'] !== me.key) return send(401, { error: 'Invalid API key' });
      if (url.pathname.startsWith('/file/')) return send(200, PNG, { 'content-type': 'image/png' });
      const name = url.pathname.replace('/api/v1/', '');
      if (name === 'api_info') return send(200, { version: '2.39.4', date: '2026-01-01' });
      if (/^uploads\/\d+$/.test(name)) return send(200, Buffer.from('Invoice 77'), { 'content-type': 'text/plain' });
      const rows = me.data[name]; if (!rows) return send(404, { error: 'Not found' });
      const page = Number(url.searchParams.get('page') ?? 1), size = Number(url.searchParams.get('page_size') ?? 25), out = rows.slice((page - 1) * size, page * size);
      send(200, ['networks', 'vlans', 'lists', 'ip_addresses'].includes(name) ? out : { [name]: out });
    });
  }).listen(port, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  me.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return me;
}
