# Runs in Pyodide while the app is built, never on a user's computer. It takes from the unpacked wheels in
# /home/pyodide what a script for a part needs, and writes it to /shapes.zip as compiled Python and as it is. From
# /circuits it takes what a script for a circuit needs, and writes that to /circuits.zip.
import importlib.metadata
import importlib.util
import json
import marshal
import os
import re
import warnings
import zipfile

warnings.simplefilter("ignore", SyntaxWarning)
HOME = "/home/pyodide/"

# Parts of Open CASCADE for pictures, documents and files. openform draws, saves and exports with its own engine.
# Without them build123d starts in a quarter of the time and in a quarter of the memory.
OUT = set(
    "_TKBin _TKBinL _TKBinXCAF _TKCAF _TKCDF _TKDE _TKDECascade _TKDEGLTF _TKDEIGES _TKDEOBJ _TKDEPLY _TKDESTEP "
    "_TKDESTL _TKDEVRML _TKLCAF _TKMeshVS _TKOpenGles _TKRWMesh _TKService _TKV3d _TKVCAF _TKXCAF _TKXSBase _TKXml "
    "_TKXmlL _TKXmlXCAF".split()
)
WHOLE = ("bd_materials", "build123d", "anytree", "numpy", "ocp_gordon", "trianglesolver.py", "typing_extensions.py")
NOT_NEEDED = ("/tests/", "/_pyinstaller/", "/f2py/", "/__pycache__/", "/_core/lib/", "/random/lib/", "_tests.")


PAIR = """
def _pair(key, name):
    value = globals().get(name)
    try:
        return {} if value is None else {key(): value}
    except (AttributeError, NameError):
        return {}

"""


def read(path):
    with open(path, "rb") as file:
        return file.read()


def files(root):
    if os.path.isfile(HOME + root):
        yield root
    for folder, _, names in os.walk(HOME + root):
        for name in names:
            yield f"{folder}/{name}"[len(HOME) :]


def toolkit(path):
    """The library that a module of nanocct speaks for, as its first lines import it."""
    found = re.search(rb"nanocct\.(_TK\w+)", read(HOME + path)[:600])
    return found[1].decode() if found else None


def needed(path):
    """The libraries that a WebAssembly library loads, as its first section names them."""
    data, at = read(HOME + path), 9

    def number():
        nonlocal at
        value = shift = 0
        while True:
            byte = data[at]
            at += 1
            value |= (byte & 127) << shift
            shift += 7
            if byte < 128:
                return value

    def text():
        nonlocal at
        size = number()
        at += size
        return data[at - size : at].decode()

    end = number() + at
    if data[8] != 0 or text() != "dylink.0":
        raise SystemExit(f"{path} is not a library as expected.")
    while at < end:
        kind = data[at]
        at += 1
        size = number()
        if kind == 2:
            return [text() for _ in range(number())]
        at += size
    return []


def without_missing(text):
    """nanocct names every list type of every library in one place. Those of the libraries that are left out go."""
    lines = []
    for line in text.split("\n"):
        if (found := re.match(r"import nanocct\.(_TK\w+)", line)) and found[1] in OUT:
            continue
        if found := re.fullmatch(r"        (\S.*): (NCollection_\w+),", line):
            line = f"        **_pair(lambda: ({found[1]}), {found[2]!r}),"
        lines.append(line)
    first = next(at for at, line in enumerate(lines) if line.startswith("class "))
    return "\n".join(lines[:first] + PAIR.split("\n") + lines[first:])


chosen = {}
for root in WHOLE + ("webcolors", "nanocct"):
    for path in files(root):
        if any(part in f"/{path}" for part in NOT_NEEDED) or not path.endswith((".py", ".so")):
            continue
        if root == "nanocct":
            name = path.split("/")[1].split(".")[0]
            if name in OUT or (name != "NCollection" and path.endswith(".py") and toolkit(path) in OUT):
                continue
        chosen[path] = read(HOME + path)
wanted = [name for path in chosen if path.startswith("nanocct/") and path.endswith(".so") for name in needed(path)]
while wanted:
    path = f"nanocct.libs/{wanted.pop()}"
    # What is not there belongs to Python itself.
    if path not in chosen and os.path.exists(HOME + path):
        chosen[path] = read(HOME + path)
        wanted += needed(path)

NCOLLECTION = "nanocct/NCollection/__init__.py"
chosen[NCOLLECTION] = without_missing(chosen[NCOLLECTION].decode()).encode()


def pack(name, files):
    with zipfile.ZipFile(name, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as out:
        for path, data in sorted(files.items()):
            if path.endswith(".py"):
                # Compiled here, because that takes seconds. Numpy changes its own descriptions, so it keeps them.
                code = compile(data, path, "exec", dont_inherit=True, optimize=0 if path.startswith("numpy") else 2)
                data = importlib.util.MAGIC_NUMBER + b"\1\0\0\0" + bytes(8) + marshal.dumps(code)
                path += "c"
            # A fixed date, so that the same wheels give the same file.
            out.writestr(zipfile.ZipInfo(path, (2026, 1, 1, 0, 0, 0)), data, zipfile.ZIP_DEFLATED, 9)


pack("/shapes.zip", chosen)

# SKiDL's libraries of parts are 68 MB and come from KiCad under another licence. Its simulation needs a GPL program.
# Neither they nor what it has for other programs goes in. circuit.py stands in for them.
SKIDL = "/circuits/skidl-3.1.0/"
KEPT = "alias bus circuit config_ design_class erc errors geometry interface logger mixins net netpinlist network node "
KEPT += "note part pckg_info pin schlib scriptinfo skidl skidlbaseobj utilities __init__"
circuits = {f"skidl/{name}.py": read(f"{SKIDL}src/skidl/{name}.py") for name in KEPT.split()}
pack("/circuits.zip", circuits | {"simp_sexp.py": read("/circuits/simp_sexp.py")})

# What each wheel says about its licence, for the list that the app shows.
listed = []
for wheel in importlib.metadata.distributions(path=[HOME, "/circuits"]):
    texts = [
        f for f in wheel.files if re.search(r"\.dist-info/(licenses/.*|(LICEN[CS]E|COPYING|NOTICE)[^/]*)$", str(f))
    ]
    listed.append(
        {
            "name": wheel.name,
            "version": wheel.version,
            "licence": wheel.metadata.get("License-Expression") or wheel.metadata.get("License") or "see its text",
            "texts": [file.locate().read_text(encoding="utf-8", errors="replace") for file in sorted(texts, key=str)],
        }
    )
listed.append({"name": "skidl", "version": "3.1.0", "licence": "MIT", "texts": [read(f"{SKIDL}LICENSE").decode()]})
if missing := [one["name"] for one in listed if not one["texts"]]:
    raise SystemExit(f"There is no licence text for {missing}.")
with open("/licences.json", "w") as file:
    json.dump(sorted(listed, key=lambda one: one["name"].lower()), file)
