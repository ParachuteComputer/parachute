#!/usr/bin/env python3
"""A default keyring in the Secret Service this D-Bus session runs (gnome-keyring), unlocked, with an empty password: the
state Omarchy's login leaves (its keyring is unlocked at sign-in), for the Linux tests (linux.yml: the key store's tests,
scripts/linux-smoke.sh). Run it in a throwaway session and home only: it makes a keyring called login and points the
`default` alias at it, as a desktop's first login does. Nothing to do when a default keyring already exists.
  python3 scripts/linux-keyring.py
(gnome-keyring 46 made one from `gnome-keyring-daemon --unlock`; newer ones don't, so the tests ask for it here.)"""
import sys

from gi.repository import Gio, GLib

BUS = "org.freedesktop.secrets"
PATH = "/org/freedesktop/secrets"


def call(conn, iface, method, args, reply):
    return conn.call_sync(BUS, PATH, iface, method, args, GLib.VariantType(reply), Gio.DBusCallFlags.NONE, 10000, None)


def main():
    conn = Gio.bus_get_sync(Gio.BusType.SESSION, None)
    (current,) = call(conn, "org.freedesktop.Secret.Service", "ReadAlias", GLib.Variant("(s)", ("default",)), "(o)").unpack()
    if current != "/":
        print(f"a default keyring is there already: {current}")
        return 0
    # a plain session: the empty password travels unencrypted, on this machine's own bus, once
    _, session = call(conn, "org.freedesktop.Secret.Service", "OpenSession", GLib.Variant("(sv)", ("plain", GLib.Variant("s", ""))), "(vo)").unpack()
    props = {"org.freedesktop.Secret.Collection.Label": GLib.Variant("s", "login")}
    secret = (session, b"", b"", "text/plain")
    (collection,) = call(
        conn,
        "org.gnome.keyring.InternalUnsupportedGuiltRiddenInterface",
        "CreateWithMasterPassword",
        GLib.Variant("(a{sv}(oayays))", (props, secret)),
        "(o)",
    ).unpack()
    call(conn, "org.freedesktop.Secret.Service", "SetAlias", GLib.Variant("(so)", ("default", collection)), "()")
    print(f"default keyring: {collection} (unlocked, empty password)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
