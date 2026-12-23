#!/usr/bin/env python3
"""Schließt das Fenster "ProjectDeck" wie ein Klick auf das X (X11: WM_DELETE_WINDOW an das Fenster).

Ablauf für den Test: Fenster suchen, "ready" melden, auf eine Zeile von stdin warten, dann sofort schließen.
Braucht python3-xlib. Unter Xvfb gibt es keinen Fenstermanager, daher geht die Nachricht direkt an das Fenster.
"""
import sys

from Xlib import X, display
from Xlib.protocol import event

TITLE = "ProjectDeck"

d = display.Display()
WM_PROTOCOLS = d.intern_atom("WM_PROTOCOLS")
WM_DELETE = d.intern_atom("WM_DELETE_WINDOW")
NET_WM_NAME = d.intern_atom("_NET_WM_NAME")
UTF8 = d.intern_atom("UTF8_STRING")


def title_of(w):
    try:
        p = w.get_full_property(NET_WM_NAME, UTF8)
        if p and p.value:
            return p.value.decode("utf-8", "replace") if isinstance(p.value, bytes) else str(p.value)
        return w.get_wm_name()
    except Exception:
        return None


def find(w):
    if title_of(w) == TITLE:
        try:
            if WM_DELETE in (w.get_wm_protocols() or []):
                return w
        except Exception:
            pass
    try:
        children = w.query_tree().children
    except Exception:
        return None
    for c in children:
        r = find(c)
        if r is not None:
            return r
    return None


win = find(d.screen().root)
if win is None:
    print("nowindow", flush=True)
    sys.exit(2)
print("ready", flush=True)
sys.stdin.readline()
msg = event.ClientMessage(window=win, client_type=WM_PROTOCOLS, data=(32, [WM_DELETE, X.CurrentTime, 0, 0, 0]))
win.send_event(msg, event_mask=X.NoEventMask)
# sync statt flush: auf den X-Server warten. Endet das Skript vorher, trennt er die Verbindung womöglich,
# ohne die Nachricht noch zu lesen; das Fenster bliebe dann offen.
d.sync()
print("closed", flush=True)
