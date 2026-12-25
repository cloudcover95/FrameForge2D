# FrameForge 2D

Hard-split web/itch kernel from [FrameForge](https://github.com/cloudcover95/FrameForge).

- 60 Hz canvas host
- Original roster: Vesper, Quill, Relay, Forge
- Seasons share one legal floor
- Couch / CPU / PeerJS party
- Live: https://cloudcover95.itch.io/frameforge2d

This repo is the browser game + JuniorHome local launch (`v0.4.2`).

```bash
make gate                                    # JSON + Python trit tick + JS 0-multiply kernel + SHA-256 manifest gate
python3 tools/serve_local.py --port 8000     # Serve strictly on http://127.0.0.1:8000/play.html (?elev=1&trit=1)
python3 tools/pack_itch_zip.py               # Package reproducible itch.io archive
python3 -m python.frameforge.cli serve-2d    # Or launch from the sibling FrameForge tree
```

A separate Grok 3D web experiment (procedural primitives, no Blender) lives in the Unreal repo as [`web3d-grok/`](https://github.com/cloudcover95/FrameForge/tree/main/web3d-grok). It is a learning slice, not this kernel.

Not a Nintendo product.
