#!/usr/bin/env python3
"""Full-desktop screenshot on GNOME Wayland via Mutter ScreenCast + GStreamer (no portal dialog).
Usage: screenshot.py out.png
"""
import subprocess, sys
from gi.repository import Gio, GLib

out = sys.argv[1]
N = "org.gnome.Mutter.ScreenCast"
bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)


def call(path, iface, method, params, sig):
    return bus.call_sync(N, path, iface, method, params, GLib.VariantType(sig), Gio.DBusCallFlags.NONE, 5000, None)


sess = call("/org/gnome/Mutter/ScreenCast", N, "CreateSession", GLib.Variant("(a{sv})", ({},)), "(o)").unpack()[0]
dc = bus.call_sync("org.gnome.Mutter.DisplayConfig", "/org/gnome/Mutter/DisplayConfig", "org.gnome.Mutter.DisplayConfig",
                   "GetCurrentState", None, None, Gio.DBusCallFlags.NONE, 5000, None).unpack()
connector = dc[1][0][0][0]
stream = call(sess, N + ".Session", "RecordMonitor", GLib.Variant("(sa{sv})", (connector, {})), "(o)").unpack()[0]
node = {}
loop = GLib.MainLoop()


def on_sig(conn, sender, path, iface, name, params, _):
    node["id"] = params.unpack()[0]
    loop.quit()


bus.signal_subscribe(N, N + ".Stream", "PipeWireStreamAdded", stream, None, Gio.DBusSignalFlags.NONE, on_sig, None)
call(sess, N + ".Session", "Start", None, "()")
GLib.timeout_add(5000, loop.quit)
loop.run()
try:
    subprocess.run(["gst-launch-1.0", "-q", "pipewiresrc", f"path={node['id']}", "num-buffers=3", "!", "videoconvert", "!",
                    "pngenc", "snapshot=true", "!", "filesink", f"location={out}"], check=True, timeout=15)
finally:
    call(sess, N + ".Session", "Stop", None, "()")
print("saved", out)
