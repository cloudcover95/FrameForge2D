# SPDX-License-Identifier: MIT
# Copyright (c) 2026 JuniorCloud LLC (cloudcover95).
# FrameForge2D Local-First 60 Hz HTML5 Kernel Gate (127.0.0.1 only, zero Docker).

PYTHON ?= python3
NODE   ?= /opt/homebrew/bin/node
PORT   ?= 8000

.PHONY: gate json-check trit-py-gate kernel-js-gate standards-gate manifest pack serve

json-check:
	$(PYTHON) tools/check_json.py

trit-py-gate:
	$(PYTHON) engine/trit_tick_2d.py --selftest

kernel-js-gate:
	$(NODE) tools/selftest_kernel.mjs

manifest:
	$(PYTHON) tools/audit_standards.py --write-manifest

standards-gate:
	$(PYTHON) tools/audit_standards.py --selftest

pack:
	$(PYTHON) tools/pack_itch_zip.py

serve:
	$(PYTHON) tools/serve_local.py --port $(PORT)

gate: json-check trit-py-gate kernel-js-gate standards-gate
