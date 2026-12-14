#!/usr/bin/env python3
"""Runs inside the test terminal window.

Prints a seed line (for the selection test), puts the tty in raw mode,
turns on focus reporting (ESC[?1004h) and bracketed paste, and logs every
byte it receives to <logfile> as JSON lines. Exits after <seconds>.

  term_sink.py <logfile> <seed-text> <seconds>
"""
import json
import os
import select
import sys
import termios
import time
import tty

log_path, seed, secs = sys.argv[1], sys.argv[2], float(sys.argv[3])
fd = sys.stdin.fileno()
old = termios.tcgetattr(fd)


def log(**kw):
    with open(log_path, "a", encoding="utf-8") as f:
        f.write(json.dumps(kw) + "\n")


sys.stdout.write("\x1b[2J\x1b[H" + seed + "\r\n")
sys.stdout.flush()
tty.setraw(fd)
sys.stdout.write("\x1b[?1004h\x1b[?2004h")
sys.stdout.flush()
log(event="ready", pid=os.getpid())
end = time.time() + secs
try:
    while time.time() < end:
        r, _, _ = select.select([fd], [], [], 0.1)
        if not r:
            continue
        data = os.read(fd, 4096).decode("utf-8", "replace")
        focus = None
        if "\x1b[I" in data:
            focus = "in"
        if "\x1b[O" in data:
            focus = "out" if data.rfind("\x1b[O") > data.rfind("\x1b[I") else "in"
        text = (data.replace("\x1b[I", "").replace("\x1b[O", "")
                .replace("\x1b[200~", "").replace("\x1b[201~", ""))
        log(event="input", focus=focus, text=text)
finally:
    sys.stdout.write("\x1b[?1004l\x1b[?2004l")
    sys.stdout.flush()
    termios.tcsetattr(fd, termios.TCSADRAIN, old)
