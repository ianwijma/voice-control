#!/usr/bin/env python3
"""AT-SPI helpers: find our own window, check it is active, read its text.

  atspi_probe.py <window-title-substring>   # prints state and text
"""
import sys

import gi

gi.require_version("Atspi", "2.0")
from gi.repository import Atspi  # noqa: E402


def find_frame(title_sub, app_sub=None):
    d = Atspi.get_desktop(0)
    for i in range(d.get_child_count()):
        app = d.get_child_at_index(i)
        if not app:
            continue
        if app_sub and app_sub.lower() not in (app.get_name() or "").lower():
            continue
        for j in range(app.get_child_count()):
            w = app.get_child_at_index(j)
            if w and title_sub in (w.get_name() or ""):
                return app, w
    return None, None


def is_active(frame):
    st = frame.get_state_set()
    return st.contains(Atspi.StateType.ACTIVE)


def find_text(obj, depth=0):
    """First descendant that is an editable text widget."""
    if obj is None or depth > 40:
        return None
    try:
        role = obj.get_role()
        if role in (Atspi.Role.TEXT, Atspi.Role.ENTRY, Atspi.Role.DOCUMENT_TEXT,
                    Atspi.Role.PARAGRAPH) and obj.get_text_iface():
            if obj.get_state_set().contains(Atspi.StateType.EDITABLE):
                return obj
        for k in range(obj.get_child_count()):
            r = find_text(obj.get_child_at_index(k), depth + 1)
            if r:
                return r
    except Exception:
        return None
    return None


def read_text(frame):
    t = find_text(frame)
    if not t:
        return None
    ti = t.get_text_iface()
    return Atspi.Text.get_text(ti, 0, Atspi.Text.get_character_count(ti))


if __name__ == "__main__":
    app, f = find_frame(sys.argv[1])
    if not f:
        print("not found")
        sys.exit(1)
    print("app:", app.get_name(), "| frame:", f.get_name(),
          "| active:", is_active(f))
    print("text:", repr(read_text(f)))
