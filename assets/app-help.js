/* Help: short answers to what people want to do, with the way there. Found by its own search and from the account menu. */
(function () {
  'use strict';
  var W = window.App.words, A = window.App, V = A.views, H = A.h, esc = A.esc, icon = A.icon, q = '';
  function to(hash, text) { return '<a href="' + hash + '">' + text + '</a>'; }
  /* the name of a group, or: question, answer, admins only */
  function all() {
    return [
      'Finding and documenting',
      ['Find something fast', 'Press <span class="kbd">/</span> and type. Atlas looks at names, fields, serial numbers, IP addresses and notes. Several words narrow it down, for example a client and a device. The arrow keys go through the results, Enter opens one.'],
      ['Add a kind of asset that is not in the menu', W('The menu on the left shows the kinds this client has. “Add an asset” at its end lists all of them.')],
      ['Archive or delete?', W('Archived records disappear from lists and searches and can be restored at any time, on the client’s page under “Archived”. Deleting is for good.')],
      ['Write an article in the Knowledge Base', W('“New Article” opens an empty page to write on, with its folder and the client portal above the text. In one that is there already, click into the text. Atlas saves while you type. Start a line with - for a list, 1. for numbers, [] for boxes to tick, # for a heading or > for a quote. Paste from Word, Google Docs or a web page, and drop pictures where they belong.')],
      ['Get an earlier version of an article back', 'Open the article and choose “History”. It shows what was different and who changed it. Bringing a version back keeps the one it replaces.'],
      ['Somebody else is writing in the same article', 'Atlas tells you, and puts both changes together. Only when you both changed the same passage does it ask which one stays.'],
      ['Work through a checklist', 'Open a process and choose “Start Run”. Each run has its own ticks, and can have somebody it is assigned to and a date. Yours are listed under ' + to('#/tasks', 'My tasks') + '.'],
      ['Websites appear by themselves', W('Atlas looks at the domains it knows of a client: its website, its Microsoft 365 domains, or the email addresses of its people. A site that answers is added and watched. Delete one, and it stays away. “Find websites” on the list looks right now.')],
      [W('Hand over everything about a client'), W('On the client’s page, open the ⋯ menu and choose “Handoff document”. It prints or saves as a PDF, with or without the passwords.')],
      ['Plan a rack', 'Open the rack and drag equipment into it, or click a part and then a unit. The parts are beside the rack, on a phone in a strip above it. Click a piece to move it, change its height or take it out. Choose “Device in Atlas” to link a piece to its record. Nothing is stored until you press “Save layout”.'],
      ['Be told before something expires', 'Make an ' + to('#/admin/alerts', 'alert') + ' for dates: certificates, domains, warranties and contracts.', 1],
      ['See which devices are out of warranty', to('#/global/warranties', 'Global › Warranties') + W(' lists every device with a serial number: expired, ending soon, covered, or without a date. NinjaOne delivers the dates once “Warranty Tracking” is on there. You can also mark devices and set a date, check one at its maker, and download the list for a client.')],
      ['See more rows at once', 'Choose “Compact rows” in the account menu.'],
      ['Switch between light and dark', 'Press the moon or the sun in the header. Until you do, Atlas looks like your computer. The sign-in page goes by the time of day instead.'],
      'Passwords and sharing',
      ['Copy a password without opening it', 'Lists and search results have the buttons “User” and “Password” at the end of the row. On the page of a password, “Copy password” or Shift and C does it. Every copy is written to the activity log.'],
      ['Why can I not see a password?', W('Passwords are open to people through groups. A lock beside “Passwords” means that no group of yours covers this client. Ask an administrator.')],
      ['A changed password turned out to be wrong', 'Open the password. “Earlier passwords” below it keeps the last ten values.'],
      ['Give a login to somebody without an account', 'Open the password and choose “Share”. The link works for the time you choose, once if you want. “Request” works the other way round: somebody sends you a login.'],
      ['Send a secret that belongs to no record', 'Open the menu with your initials and choose “New secure note”: a link that shows its text once. The name you give the note is only for you.'],
      ['Protect my account', 'Turn on two-factor sign-in on your ' + to('#/profile', 'profile') + ', or add a passkey there and sign in with your fingerprint, face or device PIN.'],
      'Scripts, AI and the assistant',
      ['Ask the assistant while I work', 'Press the Atlas orb in the lower right corner, or Shift and A. It turns into a bar for your question, and the bar grows into a chat box with the answer. On another page it is a bar again, so you can read the page; the arrow in it shows the conversation. A question is about the record you have open unless you click its name away. Press the orb again, or Esc, to close it. On a phone you can drag the orb to where it is least in the way.'],
      ['Keep scripts for one client or for all', 'Under Global › ' + to('#/global/scripts', 'Scripts') + W(' is the library for every client. Each client has scripts of its own, and can get a copy of any in the library. Atlas keeps earlier versions. It does not run scripts.')],
      ['Let the assistant do the work', 'Administrators can ask it to do what they can do themselves, for example “Create the client Example Ltd with these three computers” or “Invite Dana and add her to the field team”. Additions and simple changes happen at once and are listed under the answer. Deleting, sharing, accounts, settings and connections wait for your click. Ask for a password and only you see it: the AI provider gets a stand-in. A password you type into the chat does reach the provider, so let Atlas make a new one. Attach pictures and files with the paper clip, for example a logo or a CSV file to import; the provider learns only their names. Files you ask for come as a button. What it may do is set under ' + to('#/admin/ai', 'AI') + ', and the activity log marks what it did.', 1],
      ['Have a script written or explained', 'Open a script and ask the assistant beside the editor. Mark some lines to ask about those. Nothing changes until you press “Use it”, and passwords it finds in the script are not sent.'],
      ['Bring your scripts into Atlas', 'Press “Import” under ' + to('#/global/scripts', 'Scripts') + ' and drop the files or a folder. Atlas reads the language, the description and the parameters, and warns when a script holds a password.'],
      ['Let a script take values and passwords from Atlas', W('Add a parameter to the script and say where it comes from: the client, an asset, a network or a password. Write {{Name}} where it belongs. “Fill in for a client” then shows the finished script and command to copy or download. The script itself never keeps a secret, and every use is written to the activity log.')],
      ['Keep prompts, skills and agents', 'They are under ' + to('#/ai', 'AI') + W(', for every client or for one. Import SKILL.md folders, plugins, .mcp.json or a repository as a ZIP file, or start a new one from a template.')],
      ['Build an agent and use it', 'Under ' + to('#/ai/agents', 'AI › Agents') + ', choose its model, skills, prompts, connections and scripts, and write its instructions. “Try it” talks to it here. “Download” gives you the folder for Claude Code or Codex, with a README and the variables it needs.'],
      'Connections to other systems',
      ['Keep passwords the same in Atlas and Bitwarden', 'Edit the Bitwarden connection under ' + to('#/admin/integrations', 'Integrations') + ' and choose “Both ways”. Atlas first shows what would happen. When somebody changes the same password on both sides, the password asks which version stays.', 1],
      ['Get networks and VLANs from Meraki', 'Connect Meraki under ' + to('#/admin/integrations', 'Integrations') + ' and map its organizations to your clients. Every subnet becomes a network with its gateway, DHCP and reserved addresses, and stays up to date by itself. What you type stays. One that is gone from Meraki gets the status “Deprecated”.', 1],
      ['Decide where NinjaOne documents go', 'Atlas puts them with the records of the same kind, and server documents onto the server itself. To change that, open the menu of the NinjaOne connection under ' + to('#/admin/integrations', 'Integrations') + ', choose “Mapping” and tick “I manage the mapping myself”: for every template the list it goes to, and for every field where it lands, whether it is left out and whether it is encrypted. You can also ask the assistant, for example “Put the ISP documents under Vendors”. It prepares the change and you apply it.', 1],
      ['Document backups from Datto and Slide', 'Connect them under ' + to('#/admin/integrations', 'Integrations') + W('. For Slide, an account owner makes an account API token with the preset “Read only” and chooses how long it lasts, because new ones end after 90 days. The record of a backup then leads to the servers it protects, and each server to its backup.'), 1],
      ['See how a Meraki site is set up', 'Open its firewall, switch or access point. Port forwarding, VPN, internet connections, switch ports and Wi-Fi networks stand there as Meraki has them, and the end of support is under Expirations. Wi-Fi passwords and VPN secrets are never copied.', 1],
      ['Keep documentation the same in Atlas and NinjaOne', 'Under ' + to('#/admin/integrations', 'Integrations') + ', open the menu of the NinjaOne connection and choose “What to sync”. Documentation and custom fields each go one way or both ways, and you choose which document templates come along. To send changes to NinjaOne, its API app needs the scope “Management”. Atlas first shows what would happen. When both sides change the same text, the record asks which version stays.', 1],
      ['Get your scripts from NinjaOne', 'Under ' + to('#/admin/integrations', 'Integrations') + ', open the menu of the NinjaOne connection, choose “What to sync” and tick “Scripts”. Your own scripts then stand in the ' + to('#/global/scripts', 'library') + ' with their description and variables. NinjaOne does not give the code to other programs: open a script there and paste its code once. Atlas marks a script when it has changed in NinjaOne since.', 1],
      ['Get your contacts from NinjaOne', 'Under ' + to('#/admin/integrations', 'Integrations') + W(', open the menu of the NinjaOne connection, choose “What to sync” and tick “Contacts”. They become people of their client. Somebody who is there with the same email address is filled in, not added again. With documentation on, what is related in NinjaOne is also related in Atlas.'), 1],
      ['Use a password in NinjaOne scripts', 'Open the password and press “Connect a field” under “For scripts in NinjaOne”. It is then a secret custom field of the organization, a location or a device, and stays the same on both sides. When you fill in a script, tick “It runs in NinjaOne”: the script reads the password there and does not contain it.', 1],
      ['Sync passwords with NinjaOne', 'Turn on “Passwords” under “What to sync” of the NinjaOne connection and sign in there once. It covers passwords inside documents and custom fields. They are encrypted in Atlas and only shown to people who may see the client’s passwords.', 1],
      ['Connect NinjaOne, CIPP, Bitwarden and others', 'Under ' + to('#/admin/integrations', 'Integrations') + W(', connect the provider, then choose which of its customers is which client. Nothing is imported before that.'), 1],
      ['See who runs a Microsoft 365 tenant, how its email works, and which app secret ends soon', W('CIPP fills three kinds of records for each client. “Cloud Accounts” has the administrators with their roles, the sign-in rules and when your own access ends. “Email” has the shared mailboxes, forwarding to outside, connectors and rules. “API Secrets” has each app with the date its secret or certificate ends, but never the secret itself.')],
      'Running Atlas',
      ['Bring everything over from another documentation system', to('#/admin/import', 'Import Data') + ' copies it with an API key of that system. It can be run again, and never overwrites what is in Atlas.', 1],
      ['See whether Atlas runs as it should', to('#/admin', 'Admin') + ' starts with what needs attention: failed connections, backups or email that are off, and people who sign in with only a password. The button beside each one starts the fix.', 1],
      ['See what needs attention across all clients', to('#/global', 'Global') + ' starts with websites that are down, dates that have passed or come within 30 days, flags to review and what has no documentation yet.'],
      ['Choose between a menu and cards', 'Admin, Global and AI show a menu that stays on the left. The two small buttons at its top change that section to a page of cards, and back. Atlas remembers what you choose.'],
      ['Decide who sees which passwords', W('Make a ') + to('#/admin/groups', 'group') + W(', choose the clients it opens, and put people in it. Administrators see all of them.'), 1],
      ['Invite somebody', 'Set up ' + to('#/admin/email', 'email') + ' first, so that Atlas can send the invitation. Then add them under ' + to('#/admin/users', 'Users') + '.', 1],
      [W('Let clients see their own documentation'), W('Give somebody an account with the role “Client portal” and choose what is shown under ') + to('#/admin/portal', 'Client Portal') + '.', 1],
      ['Back up Atlas', 'Under ' + to('#/admin/export', 'Export Data') + ', give Atlas an S3 bucket. Keep a copy of the server’s ATLAS_SECRET somewhere else: without it a backup cannot be read.', 1],
      ['Change the fields of a kind of asset', to('#/admin/asset-layouts', 'Asset Layouts') + ' hold the fields, the icon and the group in the menu. A field of the type “Secret” is encrypted.', 1]
    ].filter(function (x) { return typeof x === 'string' || !x[2] || A.isAdmin(); });
  }
  function list() {
    var t = q.trim().toLowerCase(), group = '', h = '';
    all().forEach(function (x) {
      if (typeof x === 'string') { group = x; return; }
      if (t && !t.split(/\s+/).every(function (w) { return (x[0] + ' ' + x[1].replace(/<[^>]+>/g, '')).toLowerCase().indexOf(w) >= 0; })) return;
      h += (group ? '<h2 class="help__group">' + group + '</h2>' : '') + '<details class="card help"' + (t ? ' open' : '') + '><summary>' + x[0] + '</summary><p>' + x[1] + '</p></details>'; group = '';
    });
    return h || '<div class="card"><div class="empty"><p>Nothing about “' + esc(q.trim()) + '”. Try another word.</p></div></div>';
  }
  V.help = function () {
    return { nav: '', title: 'Help', html: '<div class="page"><div class="titlebar"><div class="titlebar__name"><span class="icon-tile">' + icon('c:knowledge-base') + '</span><h1>Help</h1></div><div class="btn-group">' + H.btn('Keyboard shortcuts', 'shortcuts', '', 'keyboard') + '</div></div>' +
      '<label class="toolbar__search measure" style="margin-bottom:16px">' + icon('search', 'icon--sm') + '<span class="sr-only">Search the help</span><input type="search" id="help-q" data-act="help-q" placeholder="What do you want to do?" value="' + esc(q) + '"></label><div class="measure" id="help-list">' + list() + '</div></div>' };
  };
  var input0 = A.extraInput;
  A.extraInput = function (act, el) { if (act === 'help-q') { q = el.value; document.getElementById('help-list').innerHTML = list(); return; } return input0 && input0(act, el); };
})();
