# FrameForge 2D (scene pack)

**Note on naming:** FrameForge collides with established commercial previz software. Prefer systems-native alias (`scenecore` or ports under `gaia` / `JuniorStoneField`) to match `goldend` / `osai` / `gaia` stack. Protocol remains `goldend-osai-omega/1`.

Hard-split web/itch kernel from [FrameForge](https://github.com/cloudcover95/FrameForge).

- 60 Hz canvas host
- Original roster: Vesper, Quill, Relay, Forge
- Seasons share one legal floor
- Couch / CPU / PeerJS party
- Live: https://cloudcover95.itch.io/frameforge2d

This repo is the browser game + JuniorHome local launch.

```
python3 -m python.frameforge.cli serve-2d   # from the FrameForge tree
```

A separate Grok 3D web experiment (procedural primitives, no Blender) lives in the Unreal repo as [`web3d-grok/`](https://github.com/cloudcover95/FrameForge/tree/main/web3d-grok). It is a learning slice, not this kernel.

Not a Nintendo product.
