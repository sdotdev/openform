# Runs a build123d script and gives its bodies. It comes after box.py, in the same names.
import io
import re
import tokenize

# scipy is 14 MB, and build123d asks it for little. These are the three things that common scripts need.


class _Points:
    """Which points are close to each other. build123d joins edges by it."""

    def __init__(self, data):
        import numpy

        self._data = numpy.asarray(data, dtype=float).reshape(len(data), -1)

    def query_pairs(self, r, output_type="set"):
        import numpy

        order = numpy.argsort(self._data[:, 0], kind="stable")
        points = self._data[order]
        ends = numpy.searchsorted(points[:, 0], points[:, 0] + r, side="right")
        pairs = set()
        for i, end in enumerate(ends):
            near = numpy.flatnonzero(((points[i + 1 : end] - points[i]) ** 2).sum(axis=1) <= r * r)
            pairs |= {tuple(sorted((int(order[i]), int(order[i + 1 + k])))) for k in near}
        return pairs if output_type == "set" else numpy.array(sorted(pairs), dtype=numpy.intp).reshape(-1, 2)


class _Hull:
    """The outline around points in a plane, for `make_hull`. `simplices` are pairs of places in the list."""

    def __init__(self, data):
        points = [tuple(map(float, point)) for point in data]
        if any(len(point) != 2 for point in points):
            raise ScriptError("A hull around points in space is not in openform.")

        def chain(order):
            line = []
            for i in order:
                while len(line) > 1:
                    (ax, ay), (bx, by), (x, y) = points[line[-2]], points[line[-1]], points[i]
                    if (bx - ax) * (y - ay) - (by - ay) * (x - ax) > 1e-12:
                        break
                    line.pop()
                line.append(i)
            return line[:-1]

        order = sorted(range(len(points)), key=points.__getitem__)
        ring = chain(order) + chain(order[::-1])
        import numpy

        self.vertices = numpy.array(ring)
        self.simplices = numpy.array(list(zip(ring, ring[1:] + ring[:1])))


def _least(function, bounds, options=None, **_):
    """The place between two bounds where a function is least, by golden sections."""
    low, high = bounds
    near = (options or {}).get("xatol", 1e-7)
    share = (5**0.5 - 1) / 2
    left, right = high - share * (high - low), low + share * (high - low)
    at_left, at_right = function(left), function(right)
    while high - low > near:
        if at_left < at_right:
            high, right, at_right = right, left, at_left
            left = high - share * (high - low)
            at_left = function(left)
        else:
            low, left, at_left = left, right, at_right
            right = low + share * (high - low)
            at_right = function(right)
    x = (low + high) / 2
    return types.SimpleNamespace(x=x, fun=function(x), success=True)


_Finder.NAMES |= set(
    "ezdxf fontTools lib3mf nanocct ocp_vscode ocpsvg scipy svgelements svgpathtools svgwrite threejs_materials".split()
)
_Finder.FILL |= {
    "scipy.spatial": lambda: {"cKDTree": _Points, "ConvexHull": _Hull},
    "scipy.optimize": lambda: {"minimize_scalar": _least},
    # Scripts for the usual viewer end with these. openform shows the part anyway.
    "ocp_vscode": lambda: dict.fromkeys(
        ("show", "show_all", "show_object", "set_port", "set_defaults", "reset_show"), _nothing
    ),
}

import build123d  # noqa: E402
from nanocct.BRepTools import BRepTools  # noqa: E402

# Scripts often end by writing files. openform keeps the part itself, and has its own exports.
for _name in [n for n in dir(build123d) if n.startswith("export_")]:
    setattr(build123d, _name, _nothing)

# `width = 60  # [20:300] Width`, as in OpenSCAD's Customizer.
_NUMBER = r"[-+]?\d+(?:\.\d+)?"
_RANGE = re.compile(rf"#\s*\[\s*({_NUMBER})\s*:\s*({_NUMBER})\s*\]\s*(.*?)\s*(?:\((mm|deg|count)\))?\s*")


def _sizes(code, tree, given):
    """The numbers at the top level with a range beside them. Those that are in `given` get that value."""
    comments = {
        token.start[0]: token.string
        for token in tokenize.generate_tokens(io.StringIO(code).readline)
        if token.type == tokenize.COMMENT
    }
    sizes = []
    for step in tree.body:
        if not (isinstance(step, ast.Assign) and len(step.targets) == 1 and isinstance(step.targets[0], ast.Name)):
            continue
        found = _RANGE.fullmatch(comments.get(step.end_lineno, ""))
        if not found:
            continue
        name = step.targets[0].id
        try:
            value = ast.literal_eval(step.value)
        except ValueError:
            value = None
        if type(value) not in (int, float):
            raise ScriptError(f"The size `{name}` in line {step.lineno} has to be a plain number.")
        if any(size["id"] == name for size in sizes):
            raise ScriptError(f"The size `{name}` is there twice, the second time in line {step.lineno}.")
        low, high, label, unit = found.groups()
        size = {"id": name, "label": label or name.replace("_", " ").capitalize(), "value": value}
        sizes.append(size | {"min": float(low), "max": float(high), "unit": unit or "mm"})
        if name in given:
            new = given[name]
            whole = type(value) is int and new == int(new)
            step.value = ast.copy_location(ast.Constant(int(new) if whole else new), step.value)
    return sizes


def _bodies(made):
    """Every shape in what the script left, each where it stands, with its label and colour."""
    if isinstance(made, build123d.Builder):
        made = made._obj
    if isinstance(made, dict):
        made = made.values()
    if not isinstance(made, build123d.Shape) and hasattr(made, "__iter__"):
        return [body for one in made for body in _bodies(one)]
    if not isinstance(made, build123d.Shape):
        raise ScriptError(f"`part` has to be a solid of build123d, or a list of them, and not {type(made).__name__}.")
    if made.children:
        return [body for child in made.children for body in _bodies(child)]
    if made.wrapped is None or not made.solids():
        raise ScriptError(
            "`part` has no solid body. A sketch or a face has to be extruded, and what was cut away must not be all."
        )
    placed = made.moved(made.parent.global_location) if made.parent else made
    colour = made.color or next((up.color for up in made.path[::-1] if up.color), None)
    BRepTools.Write_s(placed.wrapped, "/body.brep")
    with open("/body.brep") as file:
        body = {"brep": file.read(), "name": str(made.label or "")[:200]}
    if colour:
        body["colour"] = "#" + "".join(f"{round(255 * max(0, min(1, x))):02x}" for x in tuple(colour)[:3])
    return [body]


def _answer(sizes, bodies):
    """A line of JSON, and behind it the bodies as they are. So the page never has to take a large text apart."""
    texts = [body.pop("brep").encode("ascii", "replace").decode() for body in bodies]
    if sum(map(len, texts)) > MOST_LETTERS:
        raise ScriptError("The part has too much detail to take over. Simplify it")
    about = [{"letters": len(text), **body} for text, body in zip(texts, bodies)]
    return json.dumps({"sizes": sizes, "bodies": about}) + "\n" + "".join(texts)


def _do(code, tree, given):
    sizes = _sizes(code, tree, given)
    names = _run(tree)
    if "part" not in names:
        raise ScriptError("The script has to leave its finished solid in a variable called `part`.")
    return _answer(sizes, _bodies(names["part"]))
