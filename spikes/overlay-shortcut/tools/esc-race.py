#!/usr/bin/env python3
"""Option B Esc test, from committed code only. Run under the desktop lock:
  flock /tmp/voice-control-desktop.lock python3 tools/esc-race.py [delays...]   (negative = press at reading start)
Starts the GTK stand-in editor and the overlay (--ozone-platform=x11 --no-shortcuts --gnome-esc).
For each delay d (seconds): start reading via the CLI (--toggle-tts), wait until the overlay logs
'esc binding added', wait d, press Esc (Mutter RemoteDesktop), then see who got it:
  stop  = gsd-media-keys ran '--stop' (log 'stop via cli'), with the key-to-stop latency
  editor = Esc reached the focused editor (binding not active yet)
Also checks Esc before and after reading reaches the editor, and that the user's
custom-keybindings value is byte-identical before and after.
"""
import os, re, subprocess, sys, time, datetime
from gi.repository import Gio, GLib

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.chdir(HERE)
E = "node_modules/.bin/electron"
TAG = "race"
LIST = "/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings"
delays = [float(x) for x in sys.argv[1:]] or [-1, -1, -1, 0, 0.05, 0.1, 0.2, 0.3, 0.5, 1.0]


def dconf_read():
    return subprocess.run(["dconf", "read", LIST], capture_output=True, text=True).stdout


def lines(path):
    try:
        with open(path) as f:
            return f.read().splitlines()
    except FileNotFoundError:
        return []


def ts(line):
    return datetime.datetime.fromisoformat(line.split(" ")[0].replace("Z", "+00:00")).timestamp()


# --- key injection, one RemoteDesktop session for the whole run
N = "org.gnome.Mutter.RemoteDesktop"
bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
def rd(path, iface, method, params, sig):
    return bus.call_sync(N, path, iface, method, params, GLib.VariantType(sig) if sig else None, Gio.DBusCallFlags.NONE, 5000, None)
sess = rd("/org/gnome/Mutter/RemoteDesktop", N, "CreateSession", None, "(o)").unpack()[0]
rd(sess, N + ".Session", "Start", None, "()")
def press(code):
    for down in (True, False):
        rd(sess, N + ".Session", "NotifyKeyboardKeycode", GLib.Variant("(ub)", (code, down)), None)
        time.sleep(0.03)
ESC = 1

before = dconf_read()
ov_log, ed_log = f"logs/{TAG}.log", f"logs/{TAG}-editor.log"
for p in (ov_log, ed_log):
    open(p, "w").close()
ed = subprocess.Popen(["python3", "tools/gtk-editor.py", ed_log, "120"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(2.5)
ov = subprocess.Popen([E, ".", "--ozone-platform=x11", "--no-shortcuts", "--gnome-esc", f"--tag={TAG}", "--exit-after=120000"],
                      stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(3.5)
cli = lambda flag: subprocess.run([E, ".", "--ozone-platform=x11", f"--tag={TAG}-cli", flag], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
editor_escs = lambda: sum("key=Escape" in l for l in lines(ed_log))
stops = lambda: [l for l in lines(ov_log) if "stop via cli" in l]
results = []
try:
    n0 = editor_escs(); press(ESC); time.sleep(0.8)
    results.append(("Esc before reading", "editor" if editor_escs() > n0 else "LOST"))
    for d in delays:
        # d >= 0: wait for 'esc binding added', then d. d < 0: press as soon as reading starts (before the write).
        marker = "esc binding added" if d >= 0 else "idle -> reading"
        added0 = sum(marker in l for l in lines(ov_log))
        subprocess.Popen([E, ".", "--ozone-platform=x11", f"--tag={TAG}-cli", "--toggle-tts"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        t_end = time.time() + 6
        while time.time() < t_end and sum(marker in l for l in lines(ov_log)) == added0:
            time.sleep(0.005)
        time.sleep(max(d, 0))
        e0, s0 = editor_escs(), len(stops())
        t_key = time.time(); press(ESC)
        time.sleep(2.5)
        label = f"Esc {int(d*1000)} ms after binding added" if d >= 0 else "Esc right when reading starts"
        if len(stops()) > s0:
            results.append((label, f"stop, key->stop {int((ts(stops()[-1]) - t_key)*1000)} ms"))
        else:
            results.append((label, "editor (binding not active yet)" if editor_escs() > e0 else "LOST"))
            cli("--stop"); time.sleep(1)
    n0 = editor_escs(); press(ESC); time.sleep(0.8)
    results.append(("Esc after reading", "editor" if editor_escs() > n0 else "LOST"))
finally:
    rd(sess, N + ".Session", "Stop", None, "()")
    ov.terminate(); ed.terminate()
    ov.wait(10); ed.wait(10)
    time.sleep(0.5)
after = dconf_read()
for k, v in results:
    print(f"{k}: {v}")
print("binding write times:", ", ".join(re.findall(r"esc binding added \(.*?\) in (\d+ ms)", "\n".join(lines(ov_log)))))
print("cleanup lines:", "; ".join(l.split("] ", 1)[1] for l in lines(ov_log) if "removed (" in l and "mode=" not in l) or "none needed")
print("keybindings identical before/after:", before == after, repr(before.strip()), repr(after.strip()))
