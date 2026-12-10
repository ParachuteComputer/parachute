#!/usr/bin/env python3
"""Drive the Linux app the way a person would, through AT-SPI (the accessibility tree Orca reads), for the Linux
workflow's smoke test (scripts/linux-smoke.sh). The Linux twin of scripts/mac-ax.swift, with only what that test needs:
  python3 scripts/linux-ax.py <process> dump                  print the app's tree (role, name, text)
  python3 scripts/linux-ax.py <process> wait <text> [secs]    wait until something shows <text>
  python3 scripts/linux-ax.py <process> press <text>          press the button or link that says <text>
  python3 scripts/linux-ax.py <process> type <field> <text>   type into the field labelled or placeholdered <field>
press and type wait up to 10 s for what they look for (a page may still be loading); exit 1 when it never shows.
<process> is the app's name on the accessibility bus (the binary's: parachute-app). Needs python3-gi with Atspi 2.0 and a
session D-Bus with the accessibility bus (at-spi2-core)."""
import sys
import time

import gi

gi.require_version("Atspi", "2.0")
from gi.repository import Atspi  # noqa: E402

PRESSABLE = {"push button", "link", "toggle button", "check box", "radio button", "menu item"}
FIELD = {"entry", "password text", "text", "editbar"}


def app(name):
    desktop = Atspi.get_desktop(0)
    for i in range(desktop.get_child_count()):
        a = desktop.get_child_at_index(i)
        if a is not None and (a.get_name() or "").lower() == name.lower():
            return a
    return None


def walk(node, depth=0, limit=60):
    """Every element under `node`, depth first (WebKit's trees are deep, but not this deep)."""
    if node is None or depth > limit:
        return
    yield node, depth
    try:
        n = node.get_child_count()
    except Exception:
        return
    for i in range(n):
        try:
            child = node.get_child_at_index(i)
        except Exception:
            continue
        yield from walk(child, depth + 1, limit)


def role(e):
    try:
        return e.get_role_name() or ""
    except Exception:
        return ""


def name(e):
    try:
        return e.get_name() or ""
    except Exception:
        return ""


def text(e):
    try:
        t = e.get_text_iface() if hasattr(e, "get_text_iface") else None
        if t is None:
            return ""
        return Atspi.Text.get_text(t, 0, Atspi.Text.get_character_count(t)) or ""
    except Exception:
        return ""


def attrs(e):
    try:
        return e.get_attributes() or {}
    except Exception:
        return {}


def says(e, want):
    return want in name(e) or want in text(e).replace("￼", "")


def find(proc, pred, secs):
    end = time.time() + secs
    while True:
        a = app(proc)
        if a is not None:
            for e, _ in walk(a):
                if pred(e):
                    return e
        if time.time() >= end:
            return None
        time.sleep(0.25)


def dump(proc):
    a = app(proc)
    if a is None:
        names = [name(Atspi.get_desktop(0).get_child_at_index(i)) for i in range(Atspi.get_desktop(0).get_child_count())]
        print(f"no {proc} on the accessibility bus; there: {names}")
        return 1
    for e, d in walk(a):
        t = text(e).replace("￼", "").strip()
        print(f"{'  ' * d}{role(e)} {name(e)!r}" + (f" text={t[:80]!r}" if t and t != name(e) else ""))
    return 0


def actions(e):
    try:
        act = e.get_action_iface() if hasattr(e, "get_action_iface") else None
        return Atspi.Action.get_n_actions(act) if act is not None else 0
    except Exception:
        return 0


def press(proc, want):
    # a button or link that says it; else anything named exactly that which can be pressed (a <details> summary, a
    # disclosure, is "unknown" in WebKit's tree)
    e = find(proc, lambda e: (role(e) in PRESSABLE and (name(e).strip() == want or says(e, want)))
             or (name(e).strip() == want and actions(e) > 0), 10)
    if e is None:
        print(f"no button or link says {want!r}", file=sys.stderr)
        return 1
    act = e.get_action_iface() if hasattr(e, "get_action_iface") else None
    if act is not None and Atspi.Action.get_n_actions(act) > 0:
        Atspi.Action.do_action(act, 0)
        return 0
    comp = e.get_component_iface()
    if comp is not None and Atspi.Component.grab_focus(comp):
        Atspi.generate_keyboard_event(0, "\n", Atspi.KeySynthType.STRING)
        return 0
    print(f"{want!r} can't be pressed", file=sys.stderr)
    return 1


def type_into(proc, field, value):
    def labelled(e):
        if role(e) not in FIELD:
            return False
        a = attrs(e)
        return field in name(e) or field in a.get("placeholder-text", "") or field in a.get("placeholder", "")

    e = find(proc, labelled, 10)
    if e is None:
        print(f"no field labelled {field!r}", file=sys.stderr)
        return 1
    comp = e.get_component_iface()
    if comp is not None:
        Atspi.Component.grab_focus(comp)
    # inserted, as typing does: WebKit sends the page its input events (a value set outright, set_text_contents, isn't
    # heard by a page that keeps the field's value itself, as React does)
    ed = e.get_editable_text_iface() if hasattr(e, "get_editable_text_iface") else None
    if ed is not None and Atspi.EditableText.insert_text(ed, 0, value, len(value)):
        return 0
    # a field that takes no text through AT-SPI: as typed
    Atspi.generate_keyboard_event(0, value, Atspi.KeySynthType.STRING)
    return 0


def main(argv):
    if len(argv) < 3:
        print(__doc__, file=sys.stderr)
        return 2
    proc, cmd, rest = argv[1], argv[2], argv[3:]
    if cmd == "dump":
        return dump(proc)
    if cmd == "wait" and rest:
        secs = float(rest[1]) if len(rest) > 1 else 10
        return 0 if find(proc, lambda e: says(e, rest[0]), secs) is not None else 1
    if cmd == "press" and len(rest) == 1:
        return press(proc, rest[0])
    if cmd == "type" and len(rest) == 2:
        return type_into(proc, rest[0], rest[1])
    print(__doc__, file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
