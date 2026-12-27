"""Checks edits saved by `OUT=<edits> node bench/corpus.mjs <STEP files>` without using our checks.

check_edits.py <edits folder>
Edits are compared with the unedited part after the same export, because exporting alone can shift the measured volume
of a large part by a ten-millionth or so. bench/corpus.mjs reports that shift separately, as roundTrip.
CadQuery works out what the volume, balance point and inertia should be: the original plus or minus the ring
between the two radii, or the original's two ends moved apart with a slab between them. The edited part must match,
be a valid solid, and have the expected size and number of faces.
"""
import glob, json, os, sys
from concurrent.futures import ProcessPoolExecutor


def mass(*parts):
    """Volume, balance point, and inertia about the origin, of parts added (1) or taken away (-1)."""
    from OCP.BRepGProp import BRepGProp
    from OCP.GProp import GProp_GProps
    volume, first, second = 0, [0] * 3, [0] * 6
    for shape, sign in parts:
        g = GProp_GProps()
        BRepGProp.VolumeProperties_s(shape.wrapped, g)
        v, c, m = g.Mass() * sign, g.CentreOfMass(), g.MatrixOfInertia()
        c = [c.X(), c.Y(), c.Z()]
        volume += v
        first = [f + v * x for f, x in zip(first, c)]
        about = [(1, 1), (2, 2), (3, 3), (1, 2), (1, 3), (2, 3)]
        second = [s + sign * m.Value(*k) + v * ((sum(x * x for x in c) if k[0] == k[1] else 0) - c[k[0] - 1] * c[k[1] - 1])
                  for s, k in zip(second, about)]
    return volume, [f / volume for f in first], second


def on_wall(face, hole):
    """Whether a face is part of the original hole's wall."""
    from OCP.BRepAdaptor import BRepAdaptor_Surface
    import cadquery as cq
    if face.geomType() != "CYLINDER" or abs(BRepAdaptor_Surface(face.wrapped).Cylinder().Radius() - hole["from"]) > 1e-4:
        return False
    start, along = cq.Vector(*hole["start"]), cq.Vector(*hole["dir"])
    heights = [(v.Center() - start).dot(along) for v in face.Vertices()]
    axis = BRepAdaptor_Surface(face.wrapped).Cylinder().Axis().Location()
    return ((cq.Vector(axis.X(), axis.Y(), axis.Z()) - start).cross(along).Length < 1e-3
            and min(heights) > -1e-3 and max(heights) < hole["length"] + 1e-3)


def check(job):
    import cadquery as cq
    source, path = job
    facts, name = json.load(open(path)), os.path.basename(path)[:-5]
    try:
        def load(p):
            solids = cq.importers.importStep(p).solids().vals()
            assert len(solids) == 1, "one body expected"
            return solids[0]
        a, b = load(source), load(path[:-5] + ".step")
        size = lambda s: (lambda v: [v.xmin, v.ymin, v.zmin, v.xmax, v.ymax, v.zmax])(s.BoundingBox())
        want, faces = size(a), len(a.Faces())
        if "radius" in facts:
            r0, r1 = sorted((facts["from"], facts["radius"]))
            make = lambda r: cq.Solid.makeCylinder(r, facts["length"], cq.Vector(*facts["start"]), cq.Vector(*facts["dir"]))
            ring = make(r1).cut(make(r0))
            # Many programs save a hole's wall as two halves. The edit leaves one.
            faces -= sum(on_wall(f, facts) for f in a.Faces()) - 1
            want_mass = mass((a, 1), (ring, -1 if facts["radius"] > facts["from"] else 1))
        else:
            i, big = "XYZ".index(facts["axis"]), 1e4
            shift = [0, 0, 0]
            shift[i] = facts["amount"]
            want[i + 3] += facts["amount"]
            low, high = [-big] * 3, [-big] * 3
            low[i], high[i] = facts["at"] - 2 * big, facts["at"]
            box = lambda c: cq.Solid.makeBox(2 * big, 2 * big, 2 * big, cq.Vector(*c))
            lower = a.intersect(box(low))
            cut = [f for f in lower.Faces() if abs(size(f)[i] - facts["at"]) < 1e-4 and abs(size(f)[i + 3] - facts["at"]) < 1e-4]
            slabs = [cq.Solid.extrudeLinear(f.outerWire(), f.innerWires(), cq.Vector(*shift)) for f in cut]
            want_mass = mass((lower, 1), (a.intersect(box(high)).translate(cq.Vector(*shift)), 1), *[(x, 1) for x in slabs])
            # Splitting a part with spline edges shifts CadQuery's own volume slightly (8 mm3 of 14.6 million on CTC 01),
            # so take the volume from the whole part. Balance and inertia still come from the pieces.
            want_mass = (a.Volume() + sum(x.Volume() for x in slabs), *want_mass[1:])
        problems = [] if b.isValid() else ["not valid"]
        got = mass((b, 1))
        off = dict(volume=abs(got[0] - want_mass[0]), balance=max(abs(p - q) for p, q in zip(got[1], want_mass[1])),
                   inertia=max(abs(p - q) for p, q in zip(got[2], want_mass[2])) / max(map(abs, want_mass[2])))
        if off["volume"] > 0.1 or off["balance"] > 1e-4 or off["inertia"] > 1e-6:
            problems.append("wrong mass")
        if len(b.Faces()) != faces:
            problems.append(f"{len(b.Faces())} faces, expected {faces}")
        if max(abs(x - y) for x, y in zip(want, size(b))) > 0.01:
            problems.append("wrong size")
        return dict(edit=name, **{k: float(f"{v:.2g}") for k, v in off.items()}, problems=problems)
    except Exception as e:
        return dict(edit=name, problems=[repr(e)])


if __name__ == "__main__":
    jobs = [(p.split("--")[0] + "--original.step", p) for p in sorted(glob.glob(os.path.join(sys.argv[1], "*.json")))]
    with ProcessPoolExecutor(4) as pool:
        results = list(pool.map(check, jobs))
    bad = [r for r in results if r["problems"]]
    for r in bad:
        print(json.dumps(r))
    worst = {k: max((r.get(k, 0) for r in results), default=0) for k in ("volume", "balance", "inertia")}
    print(f"{len(results) - len(bad)} of {len(results)} edits agree. Largest differences: {worst}")
    sys.exit(bool(bad) or not results)
