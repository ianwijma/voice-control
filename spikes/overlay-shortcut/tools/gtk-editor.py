#!/usr/bin/env python3
"""Native GTK4 (non-Chromium) stand-in for a text editor. Logs window focus and key presses.
Usage: gtk-editor.py <logfile> [seconds] [max]   (max = open maximized, for the stays-on-top check)
"""
import sys, datetime
import gi
gi.require_version("Gtk", "4.0")
from gi.repository import Gtk, GLib, Gio

logf = open(sys.argv[1], "a", buffering=1)
secs = int(sys.argv[2]) if len(sys.argv) > 2 else 40


def log(msg):
    logf.write(f"{datetime.datetime.now(datetime.timezone.utc).isoformat()[:-9]}Z [gtk-editor] {msg}\n")


def activate(app):
    win = Gtk.ApplicationWindow(application=app, title="S1 spike GTK editor")
    win.set_default_size(700, 300)
    view = Gtk.TextView()
    win.set_child(view)
    win.connect("notify::is-active", lambda w, _p: log("window FOCUS" if w.is_active() else "window BLUR"))
    keys = Gtk.EventControllerKey()
    keys.set_propagation_phase(Gtk.PropagationPhase.CAPTURE)
    keys.connect("key-pressed", lambda c, kv, kc, st: log(f"keydown key={Gtk.accelerator_name(kv, 0)}") or False)
    win.add_controller(keys)
    if "max" in sys.argv[3:]:
        win.maximize()
    win.present()
    view.grab_focus()
    log("gtk editor ready")
    GLib.timeout_add_seconds(secs, app.quit)


app = Gtk.Application(application_id="com.voicecontrol.S1GtkEditor",
                      flags=Gio.ApplicationFlags.NON_UNIQUE)
app.connect("activate", activate)
app.run([])
