#!/usr/bin/env python3
"""Can this GStreamer make these elements? (linux-smoke.sh asks it of the AppImage's own)
usage: linux-gst.py <libgstreamer-1.0.so.0> <element>..."""
import ctypes
import sys

gst = ctypes.CDLL(sys.argv[1])
gst.gst_element_factory_make.restype = ctypes.c_void_p
gst.gst_element_factory_make.argtypes = [ctypes.c_char_p, ctypes.c_char_p]
gst.gst_init(None, None)
missing = [e for e in sys.argv[2:] if not gst.gst_element_factory_make(e.encode(), None)]
if missing:
    sys.exit(f"GStreamer has no {', '.join(missing)}")
print(f"ok: GStreamer makes {', '.join(sys.argv[2:])}")
