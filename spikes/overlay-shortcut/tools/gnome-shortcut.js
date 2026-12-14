#!/usr/bin/env node
// Option B: add / remove the spike's GNOME custom shortcuts (only its own s1spike-* entries).
//   node tools/gnome-shortcut.js add "<command prefix>"   Ctrl+Alt+U -> <prefix> --toggle-stt, Ctrl+Alt+I -> <prefix> --stop
//   node tools/gnome-shortcut.js remove                  removes every s1spike-* entry (incl. a stale 'esc' one)
//   node tools/gnome-shortcut.js list                    prints the whole custom-keybindings value
// Both add and remove are idempotent.
const g = require('../gnome-keys');

const [cmd, prefix] = process.argv.slice(2);
if (cmd === 'add') {
  if (!prefix) { console.error('need a command prefix'); process.exit(2); }
  g.addEntry('toggle', 'S1 spike --toggle-stt', `${prefix} --toggle-stt`, '<Control><Alt>u');
  g.addEntry('stop', 'S1 spike --stop', `${prefix} --stop`, '<Control><Alt>i');
  console.log('added', g.ownIds().join(','));
} else if (cmd === 'remove') {
  g.removeAllOwn();
  console.log('removed; own entries left:', g.ownIds().length);
} else if (cmd === 'list') {
  console.log(JSON.stringify(g.readList()));
} else {
  console.error('usage: gnome-shortcut.js add <prefix> | remove | list');
  process.exit(2);
}
