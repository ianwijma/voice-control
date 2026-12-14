#!/usr/bin/env python3
"""Keyboard injection on GNOME Wayland without root or uinput.

Uses Mutter's own D-Bus API org.gnome.Mutter.RemoteDesktop (the one
gnome-remote-desktop uses). No portal dialog, no /dev/uinput.

  mutter_input.py key ctrl+v        # chord, '+' separated
  mutter_input.py type 'Héllo'      # one keysym per character (Unicode ok)

Importable: Keyboard() context manager with .chord() and .type().
"""
import sys
import time

import gi

gi.require_version("Gio", "2.0")
from gi.repository import Gio, GLib  # noqa: E402

NAMED = {
    "ctrl": 0xFFE3, "control": 0xFFE3, "shift": 0xFFE1, "alt": 0xFFE9,
    "super": 0xFFEB, "return": 0xFF0D, "enter": 0xFF0D, "tab": 0xFF09,
    "escape": 0xFF1B, "esc": 0xFF1B, "backspace": 0xFF08, "home": 0xFF50,
    "end": 0xFF57, "insert": 0xFF63, "delete": 0xFFFF,
}


def keysym_for_char(ch):
    cp = ord(ch)
    if ch == "\n":
        return 0xFF0D
    if ch == "\t":
        return 0xFF09
    if 0x20 <= cp <= 0x7E or 0xA0 <= cp <= 0xFF:
        return cp  # Latin-1 keysyms equal the code point
    return 0x01000000 | cp  # Unicode keysym


def keysym_for_name(name):
    n = name.lower()
    if n in NAMED:
        return NAMED[n]
    if len(name) == 1:
        return keysym_for_char(name.lower())
    raise ValueError("unknown key: " + name)


class Keyboard:
    BUS = "org.gnome.Mutter.RemoteDesktop"

    def __enter__(self):
        self.bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
        rd = Gio.DBusProxy.new_sync(
            self.bus, 0, None, self.BUS, "/org/gnome/Mutter/RemoteDesktop",
            self.BUS, None)
        path = rd.call_sync("CreateSession", None, 0, 5000, None).unpack()[0]
        self.sess = Gio.DBusProxy.new_sync(
            self.bus, 0, None, self.BUS, path, self.BUS + ".Session", None)
        self.sess.call_sync("Start", None, 0, 5000, None)
        time.sleep(0.15)
        return self

    def __exit__(self, *exc):
        try:
            self.sess.call_sync("Stop", None, 0, 5000, None)
        except GLib.Error:
            pass

    def _sym(self, keysym, down):
        self.sess.call_sync("NotifyKeyboardKeysym",
                            GLib.Variant("(ub)", (keysym, down)), 0, 5000, None)

    def chord(self, spec, delay=0.03):
        syms = [keysym_for_name(p) for p in spec.split("+")]
        for s in syms:
            self._sym(s, True)
            time.sleep(delay)
        for s in reversed(syms):
            self._sym(s, False)
            time.sleep(delay)

    def type(self, text, delay=0.02):
        for ch in text:
            s = keysym_for_char(ch)
            self._sym(s, True)
            time.sleep(delay)
            self._sym(s, False)
            time.sleep(delay)


if __name__ == "__main__":
    if len(sys.argv) != 3 or sys.argv[1] not in ("key", "type"):
        sys.exit(__doc__)
    with Keyboard() as kb:
        (kb.chord if sys.argv[1] == "key" else kb.type)(sys.argv[2])
