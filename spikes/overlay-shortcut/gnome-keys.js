// GNOME custom shortcuts for the spike (option B). Only touches the spike's own entries:
// <LIST>/s1spike-<id>/ . The user's own entries in the list are never removed or reordered.
// Writes are read-modify-write on the list (not atomic against a concurrent writer).
const { execFileSync } = require('child_process');

const LIST = '/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings';
const PREFIX = `${LIST}/s1spike-`;

function dconf(...args) { return execFileSync('dconf', args, { encoding: 'utf8' }).trim(); }
function q(s) { return `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`; }

function readList() { return [...dconf('read', LIST).matchAll(/'([^']*)'/g)].map((m) => m[1]); }

// An empty list is reset instead of written: the schema default is [], so nothing of the user's is lost,
// and an unset key stays unset (an explicit '@as []' would come back as unset).
function writeList(list) {
  if (list.length === 0) dconf('reset', LIST);
  else dconf('write', LIST, `[${list.map(q).join(', ')}]`);
}

function addEntry(id, name, command, binding) {
  const p = `${PREFIX}${id}/`;
  dconf('write', `${p}name`, q(name));
  dconf('write', `${p}command`, q(command));
  dconf('write', `${p}binding`, q(binding));
  const list = readList();
  if (!list.includes(p)) writeList([...list, p]); // idempotent
}

function removeEntry(id) {
  const p = `${PREFIX}${id}/`;
  const list = readList();
  if (list.includes(p)) writeList(list.filter((x) => x !== p));
  dconf('reset', '-f', p); // idempotent
}

function ownIds() {
  const fromList = readList().filter((x) => x.startsWith(PREFIX)).map((x) => x.slice(PREFIX.length, -1));
  const fromDirs = dconf('list', `${LIST}/`).split('\n').filter((x) => x.startsWith('s1spike-')).map((x) => x.slice(8, -1));
  return [...new Set([...fromList, ...fromDirs])];
}

function removeAllOwn() { for (const id of ownIds()) removeEntry(id); }

module.exports = { LIST, readList, addEntry, removeEntry, removeAllOwn, ownIds };
