#!/usr/bin/env python3
"""Spike S2: selection read + paste + type, per session x app x method.

  ./run.sh                       # everything; each window test under flock
  s2_test.py group <app> <grp>   # one locked test (called by run.sh)
  s2_test.py table               # print results/<session>.jsonl as a table

apps:   editor (gnome-text-editor) | browser (firefox) | terminal (ptyxis)
groups: select | insert-<injector>   (injector: mutter xdotool ydotool wtype)

Safety: keys are only sent after checking that the window we opened has
focus (AT-SPI for editor/terminal, document.hasFocus() for the browser).
Clipboard and primary selection text are saved and restored per group.
"""
import http.server
import json
import os
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
import uuid

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
TOOLS = os.path.join(HERE, ".tools", "root", "usr", "bin")
TOOLS_LIB = os.path.join(HERE, ".tools", "root", "usr", "lib", "x86_64-linux-gnu")
ELECTRON = os.path.join(HERE, "node_modules", ".bin", "electron")
LOCK = "/tmp/voice-control-desktop.lock"
SESSION = os.environ.get("XDG_SESSION_TYPE", "unknown")
# S2_X11_APPS=1 on a Wayland session: start the target apps as X11 clients
# (XWayland). This is NOT a GNOME on Xorg test; results are labelled apart.
X11_APPS = SESSION == "wayland" and os.environ.get("S2_X11_APPS") == "1"
APP_ENV = dict(os.environ)
if X11_APPS:
    APP_ENV.update(GDK_BACKEND="x11", MOZ_ENABLE_WAYLAND="0")
    APP_ENV.pop("WAYLAND_DISPLAY", None)
# S2_SETTER: who owns the clipboard for the paste test
SETTER = os.environ.get("S2_SETTER", "electron-x11")
# S2_PASTE_KEY: one paste chord for all apps (e.g. shift+insert) instead of
# ctrl+v / ctrl+shift+v per app
PASTE_KEY = os.environ.get("S2_PASTE_KEY")
LABEL = SESSION + ("+xwayland-apps" if X11_APPS else "") + \
    ("" if SETTER == "electron-x11" else "+setter-" + SETTER) + \
    ("+paste-" + PASTE_KEY if PASTE_KEY else "") + \
    ("+runlimit-" + os.environ["S2_RUN_LIMIT"] if os.environ.get("S2_RUN_LIMIT") else "")
RESULTS = os.path.join(HERE, "results", LABEL + ".jsonl")
TYPE_TEXT = "Héllo, wörld — ok"
# Unique per process (= per test group), so a pass can never come from
# text left on the clipboard by an earlier run.
RUN_ID = uuid.uuid4().hex[:8]
SEL_TEXT = f"s2 selected {RUN_ID}"
WORK = tempfile.mkdtemp(prefix="s2-")
LOCK_WAIT = 600   # s to wait for the desktop lock (flock -w), not run time
RUN_LIMIT = int(os.environ.get("S2_RUN_LIMIT", 90))  # s per group once locked (SIGALRM)
# S2_ONLY="editor:select browser:insert-mutter": run only these groups
ONLY = os.environ.get("S2_ONLY", "").split()
CLEANUP = 30      # s extra for closing windows + restoring the clipboard

APPS = ["editor", "browser", "terminal"]
INJECTORS = ["mutter", "xdotool", "ydotool", "wtype"]


# ---------------------------------------------------------------- helpers
def tool(name):
    p = os.path.join(TOOLS, name)
    return p if os.path.exists(p) else shutil.which(name)


def env_tools():
    e = dict(os.environ)
    if os.path.isdir(TOOLS_LIB):
        e["LD_LIBRARY_PATH"] = TOOLS_LIB + ":" + e.get("LD_LIBRARY_PATH", "")
    return e


def run(cmd, timeout=5, env=None, inp=None):
    try:
        p = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout,
                           env=env or env_tools(), input=inp)
        return p.returncode, p.stdout, p.stderr.strip()
    except subprocess.TimeoutExpired:
        return 124, "", "timeout"
    except OSError as e:
        return 127, "", str(e)


def record(app, kind, method, status, detail=""):
    os.makedirs(os.path.dirname(RESULTS), exist_ok=True)
    row = dict(session=LABEL, app=app, kind=kind, method=method,
               status=status, detail=str(detail)[:300],
               at=time.strftime("%Y-%m-%d %H:%M:%S"))
    with open(RESULTS, "a", encoding="utf-8") as f:
        f.write(json.dumps(row, ensure_ascii=False) + "\n")
    print(f"  {app:8} {kind:7} {method:28} {status:9} {row['detail'][:90]}")


# --------------------------------------------------------- clipboard read
def read_electron(which, ozone):
    if not os.path.exists(ELECTRON):
        return None, "electron not installed (run get-tools.sh)"
    e = env_tools()
    e.update(S2_OP="read", S2_WHICH=which, ELECTRON_ENABLE_LOGGING="0")
    rc, out, err = run([ELECTRON, "--ozone-platform=" + ozone,
                        os.path.join(HERE, "electron-clip.js")], 15, e)
    for line in out.splitlines():
        if line.startswith("{"):
            j = json.loads(line)
            return (j.get("text"), "") if j.get("ok") else (None, j.get("error"))
    return None, f"rc={rc} {err[-150:]}"


def read_wlpaste(which):
    t = tool("wl-paste")
    if not t:
        return None, "wl-paste missing"
    args = [t, "--no-newline"] + (["--primary"] if which == "selection" else [])
    rc, out, err = run(args, 4)
    return (out, "") if rc == 0 else (None, f"rc={rc} {err[-150:]}")


def read_xclip(which):
    t = tool("xclip")
    if not t:
        return None, "xclip missing"
    sel = "primary" if which == "selection" else "clipboard"
    rc, out, err = run([t, "-o", "-selection", sel], 4)
    return (out, "") if rc == 0 else (None, f"rc={rc} {err[-150:]}")


READERS = {
    "electron readText (x11/XWayland)": lambda w: read_electron(w, "x11"),
    "electron readText (wayland)": lambda w: read_electron(w, "wayland"),
    "wl-paste": read_wlpaste,
    "xclip (XWayland)" if SESSION == "wayland" else "xclip": read_xclip,
}
if SESSION != "wayland":
    READERS.pop("electron readText (wayland)")
    READERS.pop("wl-paste")


def quick_read(which):
    """Best-effort read used for save/restore and Ctrl+C checks."""
    for fn in (lambda: read_xclip(which), lambda: read_electron(which, "x11")):
        t, _ = fn()
        if t is not None:
            return t
    return None


def _desc(text):
    """Log length + short hash only: the saved text may be the user's."""
    if text is None:
        return "unreadable"
    import hashlib
    return f"len={len(text)} sha1={hashlib.sha1(text.encode()).hexdigest()[:8]}"


def save_clips(app):
    saved = {w: quick_read(w) for w in ("clipboard", "selection")}
    record(app, "clip", "save", "info",
           "; ".join(f"{w} {_desc(t)}" for w, t in saved.items()))
    return saved


def restore_clips(app, saved):
    """Set saved text back, then read back and log the verified result."""
    t = tool("xclip")
    notes, ok_all = [], True
    for which, text in saved.items():
        if text is None:
            notes.append(f"{which}: was unreadable, not restored")
            ok_all = False
            continue
        if not t:
            notes.append(f"{which}: xclip missing, not restored")
            ok_all = False
            continue
        sel = "primary" if which == "selection" else "clipboard"
        seen = []
        for _ in range(4):
            # xclip forks and keeps owning the selection, like the old owner
            # did. Own session: it is not part of the test's process group,
            # so a hard-timeout group kill does not undo the restore.
            subprocess.Popen([t, "-i", "-selection", sel], stdin=subprocess.PIPE,
                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                             env=env_tools(), start_new_session=True
                             ).communicate(text.encode(), timeout=5)
            time.sleep(1.0)
            back = quick_read(which)
            seen.append(back == text)
            if back == text:
                break
        ok = seen[-1]
        ok_all = ok_all and ok
        # attempts > 1 = something re-set the selection after our first set
        notes.append(f"{which}: {'restored' if ok else 'NOT restored'} "
                     f"({_desc(text)}, attempts={len(seen)}, readback ok per attempt={seen})")
    record(app, "clip", "restore", "pass" if ok_all else "fail", "; ".join(notes))


def set_clipboard(text, hold_ms=6000):
    """Start a process that owns the clipboard (S2_SETTER picks which).
    Default: Electron over XWayland (product path); Mutter bridges it."""
    e = env_tools()
    if SETTER.startswith("electron-"):
        e.update(S2_OP="write", S2_WHICH="clipboard", S2_TEXT=text,
                 S2_HOLD=str(hold_ms))
        cmd = [ELECTRON, "--ozone-platform=" + SETTER.split("-")[1],
               os.path.join(HERE, "electron-clip.js")]
        p = subprocess.Popen(cmd, stdout=subprocess.PIPE,
                             stderr=subprocess.DEVNULL, env=e, text=True)
    else:
        cmd = ([tool("wl-copy"), "--foreground"] if SETTER == "wl-copy"
               else [tool("xclip"), "-quiet", "-i", "-selection", "clipboard"])
        p = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL,
                             stderr=subprocess.DEVNULL, env=e)
        p.stdin.write(text.encode())
        p.stdin.close()
    deadline = time.time() + 5
    while time.time() < deadline:
        if quick_read("clipboard") == text:
            return p, SETTER
        time.sleep(0.2)
    return p, SETTER + " [not visible to xclip]"


# --------------------------------------------------------------- injectors
class Injector:
    def __init__(self, name):
        self.name = name

    def blocked(self):
        """Return reason string if this injector cannot run at all."""
        if self.name == "mutter":
            try:
                import mutter_input
                with mutter_input.Keyboard():
                    pass
            except Exception as e:  # noqa: BLE001
                return f"Mutter RemoteDesktop: {e}"
            return None
        if self.name == "wtype" and SESSION != "wayland":
            return "n/a: wtype is Wayland-only"
        t = tool(self.name)
        if not t:
            return f"{self.name} not installed (run get-tools.sh)"
        if self.name == "ydotool":
            if not os.access("/dev/uinput", os.W_OK):
                return "no write access to /dev/uinput (root:root 0600); ydotoold cannot start"
        if self.name == "wtype":
            rc, _, err = run([t, ""], 4)
            if rc != 0:
                return f"wtype error: {err[-120:]}"
        return None

    def context(self):
        """Evidence logged with each result (what xdotool sees as active)."""
        if self.name != "xdotool":
            return ""
        rc, out, err = run([tool("xdotool"), "getactivewindow", "getwindowname"], 4)
        return f"xdotool active X window: {out.strip() or err or 'none'!r}; "

    def chord(self, spec):
        if self.name == "mutter":
            import mutter_input
            with mutter_input.Keyboard() as kb:
                kb.chord(spec)
        elif self.name == "xdotool":
            run([tool("xdotool"), "key", "--clearmodifiers", spec], 5)
        elif self.name == "ydotool":
            codes = {"ctrl": 29, "shift": 42, "a": 30, "c": 46, "v": 47}
            keys = [codes[k] for k in spec.split("+")]
            seq = [f"{k}:1" for k in keys] + [f"{k}:0" for k in reversed(keys)]
            run([tool("ydotool"), "key"] + seq, 5)
        elif self.name == "wtype":
            parts = spec.split("+")
            args = []
            for m in parts[:-1]:
                args += ["-M", m]
            args += [parts[-1]]
            for m in reversed(parts[:-1]):
                args += ["-m", m]
            run([tool("wtype")] + args, 5)

    def type(self, text):
        if self.name == "mutter":
            import mutter_input
            with mutter_input.Keyboard() as kb:
                kb.type(text)
        elif self.name == "xdotool":
            run([tool("xdotool"), "type", "--delay", "30", text], 15)
        elif self.name == "ydotool":
            run([tool("ydotool"), "type", text], 15)
        elif self.name == "wtype":
            run([tool("wtype"), text], 15)


def setup_injector():
    """Injector used only to prepare state (select all) in select tests."""
    for n in (["mutter", "xdotool"] if SESSION == "wayland" else ["xdotool", "mutter"]):
        inj = Injector(n)
        if not inj.blocked():
            return inj
    return None


# ------------------------------------------------------------------ targets
def atspi_active(title_sub):
    try:
        import atspi_probe
        _, f = atspi_probe.find_frame(title_sub)
        return bool(f) and atspi_probe.is_active(f), f
    except Exception:  # noqa: BLE001  (no gi/Atspi: treat as not focused)
        return False, None


def atspi_missing():
    try:
        import gi
        gi.require_version("Atspi", "2.0")
        from gi.repository import Atspi  # noqa: F401
        return None
    except Exception as e:  # noqa: BLE001
        return f"python gi/Atspi missing ({e}); cannot check focus"


class Editor:
    name = "editor"
    keys = dict(select_all="ctrl+a", copy="ctrl+c", paste="ctrl+v")

    def open(self, seed):
        self.path = os.path.join(WORK, "s2target.txt")
        with open(self.path, "w", encoding="utf-8") as f:
            f.write(seed)
        cmd = (["gnome-text-editor", "-s", self.path] if shutil.which("gnome-text-editor")
               else ["gedit", "-s", self.path])
        self.p = subprocess.Popen(cmd, env=APP_ENV,
                                  stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    def focused(self):
        return atspi_active("s2target.txt")[0]

    def content(self):
        import atspi_probe
        _, f = atspi_active("s2target.txt")
        return atspi_probe.read_text(f) if f else None

    def close(self):
        self.p.terminate()
        try:
            self.p.wait(5)
        except subprocess.TimeoutExpired:
            self.p.kill()


class _State(http.server.BaseHTTPRequestHandler):
    state = {}

    def do_GET(self):
        with open(os.path.join(HERE, "page.html"), "rb") as f:
            body = f.read()
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        n = int(self.headers.get("Content-Length", 0))
        _State.state = dict(json.loads(self.rfile.read(n)), at=time.time())
        self.send_response(204)
        self.end_headers()

    def log_message(self, *a):
        pass


class Browser:
    name = "browser"
    keys = dict(select_all="ctrl+a", copy="ctrl+c", paste="ctrl+v")
    # snap Firefox can only see ~/snap/firefox/common, not hidden dirs or /tmp
    PROFILE = os.path.expanduser("~/snap/firefox/common/s2-spike-profile")

    def open(self, seed):
        from urllib.parse import quote
        _State.state = {}
        self.srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), _State)
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()
        os.makedirs(self.PROFILE, exist_ok=True)
        prefs = {
            "browser.shell.checkDefaultBrowser": False,
            "browser.aboutwelcome.enabled": False,
            "datareporting.policy.dataSubmissionEnabled": False,
            "toolkit.telemetry.reportingpolicy.firstRun": False,
            "browser.startup.homepage_override.mstone": "ignore",
            "browser.sessionstore.resume_from_crash": False,
            "browser.tabs.warnOnClose": False,
            "trailhead.firstrun.didSeeAboutWelcome": True,
        }
        with open(os.path.join(self.PROFILE, "user.js"), "w") as f:
            for k, v in prefs.items():
                f.write(f"user_pref({json.dumps(k)}, {json.dumps(v)});\n")
        url = f"http://127.0.0.1:{self.srv.server_port}/?seed={quote(seed)}"
        ff = "firefox" if shutil.which("firefox") else "firefox-esr"
        self.p = subprocess.Popen([ff, "--new-instance", "--profile",
                                   self.PROFILE, url], env=APP_ENV,
                                  stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    def _fresh(self):
        s = _State.state
        return s if s and time.time() - s["at"] < 1.0 else None

    def focused(self):
        s = self._fresh()
        return bool(s and s.get("focus"))

    def content(self):
        time.sleep(0.4)
        s = self._fresh()
        return s.get("value") if s else None

    def _pids(self):
        """Firefox processes started with our profile (argv[0] is firefox)."""
        out = []
        for d in os.listdir("/proc"):
            try:
                with open(f"/proc/{d}/cmdline", "rb") as f:
                    argv = f.read().split(b"\0")
            except OSError:
                continue
            if argv[0].endswith((b"/firefox", b"/firefox-esr")) and self.PROFILE.encode() in argv:
                out.append((d, argv[0].startswith(b"/snap/")))
        return out

    def close(self):
        # Snap Firefox ignores signals from outside its sandbox (AppArmor),
        # so signal it from inside the snap when needed.
        for sig in ("TERM", "KILL"):
            pids = self._pids()
            if not pids:
                break
            plain = [p for p, snap in pids if not snap]
            snapped = [p for p, snap in pids if snap]
            if plain:
                subprocess.run(["kill", "-" + sig] + plain)
            if snapped:
                try:
                    subprocess.run(["snap", "run", "--shell", "firefox", "-c",
                                    f"kill -{sig} {' '.join(snapped)}"], timeout=8)
                except subprocess.TimeoutExpired:
                    pass
            end = time.time() + 3
            while time.time() < end and self._pids():
                time.sleep(0.2)
        self.srv.shutdown()


class Terminal:
    name = "terminal"
    keys = dict(select_all="ctrl+shift+a", copy="ctrl+shift+c", paste="ctrl+shift+v")
    TITLE = "S2SINK"

    def open(self, seed):
        self.log = os.path.join(WORK, "term.jsonl")
        open(self.log, "w").close()
        sink = ["python3", os.path.join(HERE, "term_sink.py"), self.log, seed, "120"]
        # Ptyxis (Ubuntu 25.10+); gnome-terminal elsewhere (no default
        # select-all key there, so its select test may need a mouse instead)
        cmd = (["ptyxis", "-s", "--new-window", "-T", self.TITLE, "--"]
               if shutil.which("ptyxis")
               else ["gnome-terminal", "--wait", "--title", self.TITLE, "--"])
        self.p = subprocess.Popen(cmd + sink, env=APP_ENV,
                                  stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    def _events(self):
        with open(self.log, encoding="utf-8") as f:
            return [json.loads(x) for x in f if x.strip()]

    def focused(self):
        ok, _ = atspi_active(self.TITLE)
        if ok:
            return True
        # fallback: VT focus reporting from the sink
        foc = [e["focus"] for e in self._events() if e.get("focus")]
        return bool(foc) and foc[-1] == "in"

    def content(self):
        time.sleep(0.4)
        return "".join(e.get("text", "") for e in self._events()
                       if e["event"] == "input")

    def close(self):
        # end the sink first: its window closes, then stop the terminal
        for e in self._events():
            if e["event"] == "ready":
                try:
                    os.kill(e["pid"], signal.SIGTERM)
                except OSError:
                    pass
        self.p.terminate()
        try:
            self.p.wait(5)
        except subprocess.TimeoutExpired:
            self.p.kill()


TARGETS = {"editor": Editor, "browser": Browser, "terminal": Terminal}


def wait_focus(t, secs=15):
    end = time.time() + secs
    while time.time() < end:
        if t.focused():
            return True
        time.sleep(0.3)
    return False


# -------------------------------------------------------------------- groups
def group_select(t):
    inj = setup_injector()
    if not inj:
        for m in list(READERS) + ["Ctrl+C fallback"]:
            record(t.name, "select", m, "untested", "no working key injector to make a selection")
        return
    all_methods = list(READERS) + ["Ctrl+C fallback"]
    # Precheck: the fresh token must not be on either selection yet.
    pre = {w: quick_read(w) for w in ("selection", "clipboard")}
    stale = [w for w, v in pre.items() if v and SEL_TEXT in v]
    record(t.name, "select", "precheck token absent", "fail" if stale else "pass",
           f"token {SEL_TEXT!r}; found in {stale}" if stale else f"token {SEL_TEXT!r} not on primary/clipboard")
    if stale:
        for m in all_methods:
            record(t.name, "select", m, "untested", "token already present before test")
        return
    t.open(SEL_TEXT)
    if not wait_focus(t):
        for m in all_methods:
            record(t.name, "select", m, "untested", "our window never got focus; no keys sent")
        return
    time.sleep(0.8)
    if not t.focused():  # re-check right before sending keys
        for m in all_methods:
            record(t.name, "select", m, "untested", "focus left our window; no keys sent")
        return
    inj.chord(t.keys["select_all"])
    time.sleep(0.6)
    for m, fn in READERS.items():
        txt, err = fn("selection")
        # exact match after trimming whitespace (the terminal adds blank lines)
        ok = txt is not None and txt.strip() == SEL_TEXT
        still = t.focused()
        detail = (f"got {txt.strip()!r}" if txt is not None else err) + ("" if still else " | focus lost after read")
        missing = txt is None and ("missing" in err or "not installed" in err)
        record(t.name, "select", m,
               "pass" if ok else ("untested" if missing else "fail"), detail)
        if not still and not wait_focus(t, 3):
            break
    # Ctrl+C fallback: copy, then read CLIPBOARD
    m = f"Ctrl+C fallback ({t.keys['copy']} via {inj.name})"
    before = quick_read("clipboard")
    if before and SEL_TEXT in before:
        record(t.name, "select", m, "untested", "clipboard already held the token before copy")
        return
    if not t.focused():
        record(t.name, "select", m, "untested", "focus not on our window")
        return
    inj.chord(t.keys["copy"])
    time.sleep(0.6)
    txt = quick_read("clipboard")
    ok = txt is not None and txt.strip() == SEL_TEXT
    record(t.name, "select", m, "pass" if ok else "fail",
           f"clipboard before copy had no token; got {txt.strip() if txt else txt!r}")


def group_insert(t, inj_name):
    inj = Injector(inj_name)
    why = inj.blocked()
    if why:
        # wtype on Wayland runs and reports a real error: an observed fail
        status = "fail" if (inj_name == "wtype" and SESSION == "wayland") else \
            ("n/a" if why.startswith("n/a") else "untested")
        record(t.name, "paste", inj_name, status, why)
        record(t.name, "type", inj_name, status, why)
        return
    t.open("")
    if not wait_focus(t):
        record(t.name, "paste", inj_name, "untested", "our window never got focus; no keys sent")
        record(t.name, "type", inj_name, "untested", "our window never got focus; no keys sent")
        return
    time.sleep(0.8)
    # paste: unique marker, checked exactly (after trimming whitespace)
    marker = f"s2 paste {inj_name} {RUN_ID}"
    holder, setter = set_clipboard(marker)
    try:
        before = t.content() or ""
        ctx = inj.context()  # slow lookup: before the focus check, not after
        if wait_focus(t, 3):
            inj.chord(PASTE_KEY or t.keys["paste"])
            time.sleep(0.8)
            after = t.content() or ""
            new = after[len(before):] if after.startswith(before) else after
            record(t.name, "paste", inj_name,
                   "pass" if new.strip() == marker else "fail",
                   f"{ctx}clipboard by {setter}; want {marker!r}; got {new!r}")
        else:
            record(t.name, "paste", inj_name, "untested", "focus not on our window")
    finally:
        holder.kill()
    # type
    before = t.content() or ""
    ctx = inj.context()  # slow lookup: before the focus check, not after
    if wait_focus(t, 3):
        inj.type(" " + TYPE_TEXT)
        time.sleep(0.8)
        after = t.content() or ""
        new = after[len(before):] if after.startswith(before) else after
        record(t.name, "type", inj_name,
               "pass" if new.strip() == TYPE_TEXT else "fail", f"{ctx}got {new!r}")
    else:
        record(t.name, "type", inj_name, "untested", "focus not on our window")


class RunLimit(Exception):
    pass


def _alarm(*_):
    raise RunLimit(f"group ran longer than {RUN_LIMIT}s")


def main_group(app, grp):
    """Runs while holding the lock (started by flock). Always closes its
    window and restores the clipboard, also on SIGALRM / SIGTERM."""
    t = TARGETS[app]()
    signal.signal(signal.SIGALRM, _alarm)
    signal.alarm(RUN_LIMIT)
    saved = None
    try:
        saved = save_clips(app)
        why = atspi_missing() if app in ("editor", "terminal") else None
        if why:
            record(app, "group", grp, "untested", why)
        elif grp == "select":
            group_select(t)
        else:
            group_insert(t, grp.split("-", 1)[1])
    except BaseException as e:  # noqa: BLE001  (incl. RunLimit, SystemExit)
        record(app, "group", grp, "error", f"aborted: {e!r}")
    finally:
        signal.alarm(0)
        try:
            if hasattr(t, "p"):
                t.close()
        except Exception as e:  # noqa: BLE001
            record(app, "group", grp, "error", f"close failed: {e!r}")
        if saved is not None:
            restore_clips(app, saved)
        shutil.rmtree(WORK, ignore_errors=True)


def main_all():
    print(f"session: {SESSION}; results -> {RESULTS}")
    groups = ["select"] + [f"insert-{i}" for i in INJECTORS]
    for app in APPS:
        for g in groups:
            if ONLY and f"{app}:{g}" not in ONLY:
                continue
            print(f"[{app} {g}] waiting for lock (max {LOCK_WAIT}s) ...")
            # flock -w: lock-wait limit; RUN_LIMIT inside the group: run limit.
            # Own process group, so a hard timeout kills every child and no
            # process can keep holding the lock.
            p = subprocess.Popen(["flock", "-w", str(LOCK_WAIT), "-E", "75", LOCK,
                                  sys.executable, __file__, "group", app, g],
                                 start_new_session=True)
            try:
                rc = p.wait(LOCK_WAIT + RUN_LIMIT + CLEANUP)
            except subprocess.TimeoutExpired:
                # Wait on the whole process group (flock itself dies at once
                # on SIGTERM while its child may linger), then SIGKILL it.
                gone = False
                for sig in (signal.SIGTERM, signal.SIGKILL):
                    try:
                        os.killpg(p.pid, sig)
                    except ProcessLookupError:
                        gone = True
                        break
                    end = time.time() + 10
                    while time.time() < end:
                        p.poll()  # reap flock so its zombie does not count
                        try:
                            os.killpg(p.pid, 0)
                        except ProcessLookupError:
                            gone = True
                            break
                        time.sleep(0.2)
                    if gone:
                        break
                record(app, "group", g, "error",
                       "hard timeout: process group killed" + ("" if gone else "; group still alive!"))
                continue
            if rc == 75:
                record(app, "group", g, "untested", f"lock not free within {LOCK_WAIT}s (flock -w)")
            elif rc != 0:
                record(app, "group", g, "error", f"group exited rc={rc}")
    main_table()


def main_table():
    if not os.path.exists(RESULTS):
        print(f"no results yet ({RESULTS})")
        return
    rows, restores = {}, {}
    with open(RESULTS, encoding="utf-8") as f:
        for line in f:
            r = json.loads(line)
            if r["kind"] == "clip":
                if r["method"] == "restore":
                    restores[r["status"]] = restores.get(r["status"], 0) + 1
                continue
            rows[(r["app"], r["kind"], r["method"])] = r  # last run wins
    print("| session | app | check | method | result | detail |")
    print("| --- | --- | --- | --- | --- | --- |")
    for (app, kind, m), r in rows.items():
        d = r["detail"].replace("|", "/")
        print(f"| {r['session']} | {app} | {kind} | {m} | {r['status']} | {d} |")
    print(f"\nclipboard + primary restore checks (all runs): {restores}")


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, lambda *a: sys.exit(1))
    a = sys.argv[1:]
    if a[:1] == ["group"] and len(a) == 3:
        main_group(a[1], a[2])
    elif a[:1] == ["table"]:
        main_table()
    elif a[:1] in (["all"], []):
        main_all()
    else:
        sys.exit(__doc__)
