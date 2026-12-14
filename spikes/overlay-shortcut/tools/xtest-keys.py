#!/usr/bin/env python3
"""Send key chords to an X server via XTEST (ctypes, no xdotool). Uses $DISPLAY.
Usage: xtest-keys.py ctrl+alt+j esc a ...   (each arg = one chord; 'sleep' = 1 s pause)
"""
import ctypes, sys, time

x11 = ctypes.CDLL("libX11.so.6")
xtst = ctypes.CDLL("libXtst.so.6")
x11.XOpenDisplay.restype = ctypes.c_void_p
x11.XOpenDisplay.argtypes = [ctypes.c_char_p]
x11.XStringToKeysym.restype = ctypes.c_ulong
x11.XStringToKeysym.argtypes = [ctypes.c_char_p]
x11.XKeysymToKeycode.restype = ctypes.c_ubyte
x11.XKeysymToKeycode.argtypes = [ctypes.c_void_p, ctypes.c_ulong]
x11.XFlush.argtypes = [ctypes.c_void_p]
xtst.XTestFakeKeyEvent.argtypes = [ctypes.c_void_p, ctypes.c_uint, ctypes.c_int, ctypes.c_ulong]

NAMES = {"ctrl": "Control_L", "alt": "Alt_L", "shift": "Shift_L", "esc": "Escape", "super": "Super_L"}
d = x11.XOpenDisplay(None)
if not d:
    sys.exit("cannot open display")
for chord in sys.argv[1:]:
    if chord == "sleep":
        time.sleep(1)
        continue
    codes = [x11.XKeysymToKeycode(d, x11.XStringToKeysym(NAMES.get(p, p).encode())) for p in chord.lower().split("+")]
    for c in codes:
        xtst.XTestFakeKeyEvent(d, c, 1, 0); x11.XFlush(d); time.sleep(0.03)
    for c in reversed(codes):
        xtst.XTestFakeKeyEvent(d, c, 0, 0); x11.XFlush(d); time.sleep(0.03)
    print("sent", chord, flush=True)
    time.sleep(0.4)
