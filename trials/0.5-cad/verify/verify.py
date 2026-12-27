"""Second opinion from a full OpenCascade 7.9 build (CadQuery), separate from the app's WebAssembly build.

verify.py <dir with STEP files> [--defeature]
Prints one line per file. With --defeature it also tries the fallback: removing a rounded edge
from an imported part, which the stock replicad engine cannot do.
"""
import glob, json, os, sys
from concurrent.futures import ProcessPoolExecutor


def solids(path):
    import cadquery as cq
    return cq.importers.importStep(path).solids().vals()


def measure(path):
    import cadquery as cq
    try:
        ss = solids(path)
        if not ss:
            return dict(file=os.path.basename(path), solids=0)
        b = cq.Compound.makeCompound(ss).BoundingBox()
        return dict(file=os.path.basename(path), solids=len(ss), volume=round(sum(s.Volume() for s in ss), 4),
                    size=[round(v, 3) for v in (b.xlen, b.ylen, b.zlen)], valid=all(s.isValid() for s in ss))
    except Exception as e:
        return dict(file=os.path.basename(path), error=repr(e))


def defeature(path, radius):
    """Remove every rounded face of one radius, then try a new radius on the sharp edges."""
    from OCP.BRepAdaptor import BRepAdaptor_Surface
    from OCP.BRepAlgoAPI import BRepAlgoAPI_Defeaturing
    import cadquery as cq
    s = solids(path)[0]
    f = [x for x in s.Faces() if x.geomType() == "CYLINDER"
         and abs(BRepAdaptor_Surface(x.wrapped).Cylinder().Radius() - radius) < 1e-6]
    d = BRepAlgoAPI_Defeaturing()
    d.SetShape(s.wrapped)
    for x in f:
        d.AddFaceToRemove(x.wrapped)
    d.Build()
    ok = d.IsDone()
    out = cq.Shape.cast(d.Shape()) if ok else None
    return dict(file=os.path.basename(path), removed_radius=radius, faces=len(f), done=ok,
                volume_before=round(s.Volume(), 3), volume_after=ok and round(out.Volume(), 3), valid=ok and out.isValid())


if __name__ == "__main__":
    files = sorted(glob.glob(os.path.join(sys.argv[1], "**", "*.st*p"), recursive=True))
    with ProcessPoolExecutor(4) as pool:
        for r in pool.map(measure, files):
            print(json.dumps(r))
    if "--defeature" in sys.argv:
        print(json.dumps(defeature(os.path.join(sys.argv[1], "base.step"), 8.0)))
