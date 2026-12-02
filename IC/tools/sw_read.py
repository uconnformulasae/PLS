"""Read SolidWorks .SLDPRT / .SLDASM files without SolidWorks.

A SolidWorks 2015+ file is a list of named, deflate-compressed streams. This reads
  * the feature tree with its driving dimensions (swXmlContents/KeyWords),
  * the component list of an assembly with each instance's placement (COMPINSTANCETREE),
  * the display tessellation SolidWorks saves with the file: one triangle mesh per part
    (FaceTessellations in an assembly, DisplayLists in a part), in metres,
  * the preview image.
The tessellation is the mesh SolidWorks draws on screen (chord error ~0.01-0.1 mm on these
parts): good for dimensions, areas, volumes and CFD, not a substitute for a STEP file when exact
surfaces matter. Parts of an assembly are returned in their own part axes; ``Component.place``
moves points into assembly axes.

Usage (from the repository root):
  python tools/sw_read.py "633-01-17IC Nood.SLDPRT"                    summary
  python tools/sw_read.py data/cad/Rotor_Corner_Assembly.SLDASM --stl out_dir   one binary STL per part (mm)
  python tools/sw_read.py part.SLDPRT --preview preview.png

From Python:
  from tools.sw_read import SwFile
  f = SwFile("Rotor_Corner_Assembly.SLDASM")
  f.dimensions()            # {feature: {dimension: text}}
  f.components()            # [Component(name, file, matrix, suppressed, hidden)]
  f.meshes()                # {part name: Mesh(tris (n,3,3) [m], faces [(points, normals)])}
"""
from __future__ import annotations

import argparse
import re
import struct
import sys
import zlib
from dataclasses import dataclass, field
from pathlib import Path
from xml.etree import ElementTree as ET

import numpy as np

_MARK = b"\x14\x00\x06\x00\x08\x00"          # start of a stream record
_F3 = struct.pack("<3I", 12, 100, 2)         # header of a float32 xyz array (followed by its count)


@dataclass
class Component:
    """One instance in an assembly."""
    name: str                     # part name (file stem)
    file: str                     # path the assembly references
    matrix: np.ndarray            # 4x4, row-vector convention: p_asm = p_part @ M[:3, :3] + M[3, :3]
    suppressed: bool = False
    hidden: bool = False
    instance: int = 1

    def place(self, pts):
        return np.asarray(pts, float) @ self.matrix[:3, :3] + self.matrix[3, :3]


@dataclass
class Mesh:
    """Tessellation of one part: ``tris`` (n, 3, 3) outward-wound, metres. ``faces`` keeps the CAD
    faces apart: a list of (triangles (k, 3, 3), vertex normals (m, 3), points (m, 3))."""
    name: str
    tris: np.ndarray
    faces: list = field(default_factory=list)

    @property
    def points(self):
        return self.tris.reshape(-1, 3)

    def bounds(self):
        p = self.points
        return p.min(0), p.max(0)

    def area(self):
        return float(tri_area(self.tris).sum())

    def volume(self):
        """Enclosed volume (meaningful for a closed solid only)."""
        t = self.tris
        return float(np.einsum("ij,ij->i", t[:, 0], np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0])).sum() / 6.0)

    def placed(self, comp: Component):
        R = comp.matrix[:3, :3]
        t = comp.place(self.tris.reshape(-1, 3)).reshape(-1, 3, 3)
        if np.linalg.det(R) < 0:
            t = t[:, ::-1]
        return Mesh(self.name, t, [(comp.place(a.reshape(-1, 3)).reshape(-1, 3, 3), n @ R, comp.place(p))
                                   for a, n, p in self.faces])

    def write_stl(self, path, scale=1000.0):
        """Binary STL; ``scale`` 1000 writes millimetres (what SolidWorks exports by default)."""
        write_stl(path, self.tris * scale, self.name)


def tri_area(tris):
    return 0.5 * np.linalg.norm(np.cross(tris[:, 1] - tris[:, 0], tris[:, 2] - tris[:, 0]), axis=1)


def write_stl(path, tris, name="part"):
    tris = np.asarray(tris, "<f4")
    n = np.cross(tris[:, 1] - tris[:, 0], tris[:, 2] - tris[:, 0])
    ln = np.linalg.norm(n, axis=1, keepdims=True)
    n = np.divide(n, ln, out=np.zeros_like(n), where=ln > 0)
    rec = np.zeros(len(tris), dtype=[("n", "<f4", 3), ("v", "<f4", (3, 3)), ("a", "<u2")])
    rec["n"], rec["v"] = n, tris
    with open(path, "wb") as fh:
        fh.write(name.encode("ascii", "replace")[:80].ljust(80, b" "))
        fh.write(struct.pack("<I", len(tris)))
        fh.write(rec.tobytes())


# ----------------------------------------------------------------------------- container
def read_streams(path) -> dict:
    """{stream name: bytes}. The last copy of a stream in the file wins (older copies are stale)."""
    d = Path(path).read_bytes()
    out, i = {}, 0
    while True:
        i = d.find(_MARK, i)
        if i < 0:
            break
        if i + 26 > len(d):
            break
        _crc, _f, csz, _usz, nlen = struct.unpack_from("<5I", d, i + 6)
        if 0 < nlen <= 300 and i + 26 + nlen + csz <= len(d):
            raw = d[i + 26:i + 26 + nlen]
            name = bytes(((b << 4) & 0xF0) | (b >> 4) for b in raw).decode("latin1")   # nibble-swapped
            if name.isprintable():
                try:
                    out[name] = zlib.decompress(d[i + 26 + nlen:i + 26 + nlen + csz], -15)
                except zlib.error:
                    pass
        i += 1
    if not out:
        raise ValueError(f"{path}: no SolidWorks streams found (needs a SolidWorks 2015 or newer file)")
    return out


def _strips_to_tris(L, P, N):
    """Triangle strips (lengths L over points P) -> (k, 3, 3), wound to agree with the vertex normals N."""
    out, o = [], 0
    for l in L:
        l = int(l)
        if l >= 3:
            i = o + np.arange(l - 2)
            t = np.stack([P[i], P[i + 1], P[i + 2]], axis=1)
            nn = np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0])
            flip = np.einsum("ij,ij->i", nn, N[i] + N[i + 1] + N[i + 2]) < 0
            t[flip] = t[flip][:, ::-1]
            out.append(t[np.linalg.norm(nn, axis=1) > 0])
        o += l
    return np.concatenate(out) if out else np.zeros((0, 3, 3))


def _faces(buf, lo, hi):
    """CAD faces between byte offsets: each is [strip lengths][points][normals]."""
    faces, i = [], lo
    while True:
        i = buf.find(_F3, i, hi)
        if i < 0:
            break
        n = struct.unpack_from("<I", buf, i + 12)[0]
        j = i + 16 + 12 * n
        if n == 0 or j + 16 + 12 * n > hi or buf[j:j + 12] != _F3 or struct.unpack_from("<I", buf, j + 12)[0] != n:
            i += 1
            continue
        P = np.frombuffer(buf, "<f4", 3 * n, i + 16).reshape(n, 3).astype(float)
        N = np.frombuffer(buf, "<f4", 3 * n, j + 16).reshape(n, 3).astype(float)
        L = None
        for k in range(1, n // 3 + 2):                 # the strip-length array sits just before the points
            h = i - 16 - 4 * k
            if h < lo:
                break
            if struct.unpack_from("<4I", buf, h) == (4, 8, 2, k):
                v = np.frombuffer(buf, "<u4", k, h + 16)
                if int(v.sum()) == n:
                    L = v
                    break
        if L is not None:
            faces.append((_strips_to_tris(L, P, N), N, P))
        i = j + 16 + 12 * n
    return faces


def _mesh(name, faces):
    tris = np.concatenate([f[0] for f in faces]) if faces else np.zeros((0, 3, 3))
    return Mesh(name, tris, faces)


class SwFile:
    def __init__(self, path):
        self.path = Path(path)
        self.streams = read_streams(self.path)
        self.is_assembly = "swXmlContents/COMPINSTANCETREE" in self.streams

    # ---------------------------------------------------------------- metadata
    def _xml(self, name):
        raw = self.streams.get(name)
        if not raw:
            return None
        return ET.fromstring(raw.decode("utf-8", "ignore").strip().lstrip("﻿"))

    def dimensions(self) -> dict:
        """{feature name: {dimension name: text as shown in SolidWorks}} for features that have any.
        Values are in the document's units (not stored here: inches on the UConn parts)."""
        root = self._xml("swXmlContents/KeyWords")
        out = {}
        for el in (root if root is not None else []):
            dims = {d.get("Name"): (d.text or "") for d in el.findall("Dimension")}
            if dims:
                out[el.get("Name")] = dims
        return out

    def features(self) -> list:
        root = self._xml("swXmlContents/KeyWords")
        return [(el.tag, el.get("Name"), el.get("Type")) for el in (root if root is not None else [])]

    def material(self):
        root = self._xml("swXmlContents/KeyWords")
        for el in (root if root is not None else []):
            if el.tag == "Configuration" and el.get("Material"):
                m = el.get("Material")
                return None if "not specified" in m else m
        return None

    def components(self) -> list:
        """Instances of an assembly, in tree order (empty for a part)."""
        root = self._xml("swXmlContents/COMPINSTANCETREE")
        if root is None:
            return []
        ns = {"s": "http://www.solidworks.com/sw2003/schema"}
        files = {f.get("id"): f.get("swPath") for f in root.iterfind(".//s:swFile", ns)}
        model_file = {m.get("id"): files.get(m.get("swFileRef")) for m in root.iterfind(".//s:swModel", ns)}
        out = []
        for r in root.iterfind(".//s:swReference", ns):
            M = np.array(r.get("swTransform").split(), float).reshape(4, 4)
            out.append(Component(r.get("swComponentName"), model_file.get(r.get("swModelRef"), ""), M,
                                 r.get("swSuppressed") == "YES", r.get("swHidden") == "YES",
                                 int(r.get("swReferenceNumber", 1))))
        return out

    def preview_png(self):
        return self.streams.get("PreviewPNG")

    # ---------------------------------------------------------------- geometry
    def meshes(self) -> dict:
        """{part name: Mesh} in part axes, metres. A part file gives one mesh under its own name."""
        tess = [k for k in self.streams if k.startswith("FaceTessellations/") and not k.endswith("Directory")]
        if not self.is_assembly or not tess:
            buf = self.streams.get("Contents/DisplayLists", b"")
            faces = _faces(buf, 0, len(buf))
            if not faces:
                raise ValueError(f"{self.path.name}: no display tessellation saved in the file "
                                 "(open it in SolidWorks, rebuild, save - or export an STL)")
            return {self.path.stem: _mesh(self.path.stem, faces)}
        buf = self.streams[tess[0]]
        ids = self._tess_directory()
        starts = sorted((buf.find(key), name) for name, key in ids.items() if buf.find(key) >= 0)
        out = {}
        for (a, name), b in zip(starts, [s for s, _ in starts[1:]] + [len(buf)]):
            faces = _faces(buf, a, b)
            if faces:
                out[name] = _mesh(name, faces)
        return out

    def _tess_directory(self) -> dict:
        """{part name: 8-byte block id} from FaceTessellations/Directory (first instance of each part)."""
        d = self.streams.get("FaceTessellations/Directory", b"")
        ents, i = [], 0
        while True:
            i = d.find(b"\xff\xfe\xff", i)
            if i < 0 or i + 4 > len(d):
                break
            n = d[i + 3]
            name = d[i + 4:i + 4 + 2 * n].decode("utf-16le", "ignore")
            j = d.find(b"\xff\xfe\xff", i + 4 + 2 * n)
            ents.append((name, d[i + 4 + 2 * n:j if j >= 0 else len(d)]))
            i = i + 4 + 2 * n
        out = {}
        for (name, rec), (nxt, nrec) in zip(ents, ents[1:]):
            # "<part>-<n>@<assembly>" followed by a block entry holding its index; the id is the
            # last 8 bytes of the instance record
            if "@" in name and len(rec) >= 28 and nxt and len(nrec) >= 4 and nrec[:4] != b"\xff\xff\xff\xff":
                part = re.sub(r"-\d+$", "", name.split("@")[0])
                out.setdefault(part, rec[20:28])
        return out

    def placed_meshes(self, visible_only=True) -> list:
        """[(Component, Mesh in assembly axes)] for every instance with a saved tessellation."""
        meshes = self.meshes()
        out = []
        for c in self.components():
            if c.name in meshes and not c.suppressed and not (visible_only and c.hidden):
                out.append((c, meshes[c.name].placed(c)))
        return out


# ----------------------------------------------------------------------------- CLI
def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("file", type=Path)
    ap.add_argument("--stl", type=Path, help="folder to write one binary STL per part (part axes)")
    ap.add_argument("--stl-scale", type=float, default=1000.0, help="metres x this (default 1000 = mm)")
    ap.add_argument("--preview", type=Path, help="write the embedded preview PNG here")
    a = ap.parse_args(argv)

    f = SwFile(a.file)
    print(f"{a.file.name}: {'assembly' if f.is_assembly else 'part'}, {len(f.streams)} streams"
          + (f", material {f.material()}" if f.material() else ""))
    dims = f.dimensions()
    if dims:
        print("\nDimensions (document units):")
        for feat, d in dims.items():
            print(f"  {feat:<24s} " + "  ".join(f"{k}={v}" for k, v in d.items()))
    comps = f.components()
    if comps:
        print("\nComponents:")
        for c in comps:
            flag = " (suppressed)" if c.suppressed else " (hidden)" if c.hidden else ""
            print(f"  {c.name}-{c.instance:<3d} at {np.round(1e3 * c.matrix[3, :3], 2)} mm{flag}")
    meshes = f.meshes()
    print("\nMeshes (part axes):")
    for name, m in meshes.items():
        lo, hi = m.bounds()
        print(f"  {name:<40s} {len(m.faces):4d} faces {len(m.tris):6d} tris  size "
              f"{' x '.join(f'{1e3 * s:.1f}' for s in hi - lo)} mm  area {1e4 * m.area():.1f} cm^2  "
              f"volume {1e6 * m.volume():.1f} cm^3")
    if a.stl:
        a.stl.mkdir(parents=True, exist_ok=True)
        for name, m in meshes.items():
            m.write_stl(a.stl / f"{name}.STL", a.stl_scale)
        print(f"\nWrote {len(meshes)} STL file(s) to {a.stl}")
    if a.preview and f.preview_png():
        a.preview.write_bytes(f.preview_png())
        print(f"Wrote {a.preview}")


if __name__ == "__main__":
    sys.exit(main())
