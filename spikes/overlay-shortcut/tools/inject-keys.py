#!/usr/bin/env python3
"""Inject key chords on GNOME Wayland via org.gnome.Mutter.RemoteDesktop (no uinput, no sudo).
Keys reach whatever window has focus, and compositor/portal shortcuts see them like real keys.
Usage: inject-keys.py ctrl+alt+j [esc] [a] ...   (each arg = one chord, 0.4 s apart; 'sleep' = 1 s pause)
"""
import sys, time
from gi.repository import Gio, GLib

CODES = {"esc": 1, "ctrl": 29, "alt": 56, "shift": 42, "super": 125, "a": 30, "b": 48, "j": 36, "k": 37,
         "l": 38, "u": 22, "i": 23, "d": 32, "f9": 67, "enter": 28, "tab": 15, "space": 57}
N = "org.gnome.Mutter.RemoteDesktop"
bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)


def call(path, iface, method, params, sig):
    return bus.call_sync(N, path, iface, method, params, GLib.VariantType(sig) if sig else None,
                         Gio.DBusCallFlags.NONE, 5000, None)


session = call("/org/gnome/Mutter/RemoteDesktop", N, "CreateSession", None, "(o)").unpack()[0]
S = N + ".Session"
call(session, S, "Start", None, "()")


def key(code, down):
    call(session, S, "NotifyKeyboardKeycode", GLib.Variant("(ub)", (code, down)), None)


try:
    for chord in sys.argv[1:]:
        if chord == "sleep":
            time.sleep(1)
            continue
        codes = [CODES[p] for p in chord.lower().split("+")]
        for c in codes:
            key(c, True); time.sleep(0.03)
        for c in reversed(codes):
            key(c, False); time.sleep(0.03)
        print("sent", chord, flush=True)
        time.sleep(0.4)
finally:
    call(session, S, "Stop", None, "()")
