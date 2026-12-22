# Drückt Strg+Alt+P wie auf der Tastatur (Linux, X11). Für tests/e2e/e2e.mjs.
from Xlib import X, XK, display
from Xlib.ext import xtest

d = display.Display()
keys = [d.keysym_to_keycode(XK.string_to_keysym(k)) for k in ("Control_L", "Alt_L", "p")]
for k in keys:
    xtest.fake_input(d, X.KeyPress, k)
for k in reversed(keys):
    xtest.fake_input(d, X.KeyRelease, k)
d.sync()
