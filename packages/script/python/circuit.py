# Runs a SKiDL script and gives what it joins. It comes after box.py, in the same names. SKiDL without its libraries
# of parts, without the files it writes for other programs and without simulation: openform has the parts of the
# project, and its own checks.
import re

_TOOLS = ("kicad5", "kicad6", "kicad7", "kicad8", "kicad9", "kicad10", "skidl", "spice")


def _tools():
    tool = types.SimpleNamespace(default_lib_paths=list, get_fp_lib_tbl_dir=str)
    for name in _TOOLS:
        setattr(sys.modules["skidl"], name.upper(), name)
    return {
        "ALL_TOOLS": list(_TOOLS),
        "lib_suffixes": dict.fromkeys(_TOOLS, ""),
        "tool_modules": dict.fromkeys(_TOOLS, tool),
    }


_Finder.NAMES |= {"graphviz", "skidl.netlist_to_skidl", "skidl.part_query", "skidl.scripts", "skidl.tools"}
_Finder.FILL |= {
    "skidl.tools": _tools,
    "skidl.tools.spice": lambda: {"add_xspice_io": _nothing},
    "skidl.part_query": lambda: {"footprint_cache": {}},
}

import skidl  # noqa: E402
from skidl.logger import rt_logger  # noqa: E402

# Scripts often end with these. openform has its own checks and its own exports.
for _name in [n for n in dir(skidl) if n.startswith("generate_")] + ["ERC", "backup_parts", "erc_assert"]:
    setattr(skidl, _name, _nothing)
    if hasattr(skidl.Circuit, _name):
        setattr(skidl.Circuit, _name, _nothing)

_notes = []


def _plain(text):
    # SKiDL puts the places in its own files behind the words.
    return re.sub(r"\s*@ \[.*", "", str(text), flags=re.S).strip()


def _wrong(text, *_, **__):
    """SKiDL only writes a mistake down and goes on without the wire. Here it ends the script."""
    raise ScriptError(_plain(text))


rt_logger.error.func = _wrong
rt_logger.warning.func = lambda text, *_, **__: _notes.append(_plain(text)[:300])

_KINDS = skidl.Pin.types
_ROLES = {
    _KINDS.INPUT: "input",
    _KINDS.OUTPUT: "output",
    _KINDS.OPENCOLL: "output",
    _KINDS.OPENEMIT: "output",
    _KINDS.BIDIR: "input_or_output",
    _KINDS.TRISTATE: "input_or_output",
    _KINDS.PWRIN: "supply",
    _KINDS.PWROUT: "source",
}
_GROUND = re.compile(r"[ADPS]?GND\d*|VSS", re.I)

# The common parts, with the numbers and names of their pins as KiCad has them. Scripts name these from memory.
_TWO = (("1", "~"), ("2", "~"))
_DIODE = (("1", "K"), ("2", "A"))
_CELL = (("1", "+"), ("2", "-"))
_COMMON = {
    **dict.fromkeys(("R", "R_Small", "R_US", "R_Photo", "Thermistor", "C", "C_Small", "Fuse"), _TWO),
    # Pin 1 is the positive one.
    **dict.fromkeys(("C_Polarized", "C_Polarized_Small", "CP"), _TWO),
    **dict.fromkeys(("L", "Crystal", "Speaker"), (("1", "1"), ("2", "2"))),
    **dict.fromkeys(("LED", "D", "D_Schottky", "D_Zener"), _DIODE),
    **dict.fromkeys(("Battery", "Battery_Cell", "Buzzer"), _CELL),
    "R_Potentiometer": (("1", "1"), ("2", "2"), ("3", "3")),
}
_SWITCHES = {
    "SW_Push": (("1", "1"), ("2", "2")),
    "SW_SPST": (("1", "A"), ("2", "B")),
    "SW_SPDT": (("1", "A"), ("2", "B"), ("3", "C")),
}
_PREFIX = {"LED": "D", "Battery": "BT", "Battery_Cell": "BT", "Buzzer": "BZ", "Speaker": "LS", "Crystal": "Y"}
_PREFIX |= {"Thermistor": "TH", "R_Potentiometer": "RV", "Fuse": "F"}

_pieces = []


def _described(lib, name):
    """The pins of a part that a script asks for by library and name: number, name and kind."""
    lib = re.sub(r"\.(lib|kicad_sym)$", "", lib)
    if lib == "Device" and name in _COMMON:
        return _COMMON[name], _PREFIX.get(name, name.split("_")[0][0])
    # The letters say which leg is which, in the order of their numbers: makes differ in that.
    found = re.fullmatch(r"Q_(?:(?:NPN|PNP)_([BCE]{3})|(?:NMOS|PMOS)_([GDS]{3}))", str(name))
    if lib == "Device" and found and len(set(legs := found[1] or found[2])) == 3:
        return [(str(n), leg) for n, leg in enumerate(legs, 1)], "Q"
    if lib == "Switch" and name in _SWITCHES:
        return _SWITCHES[name], "SW"
    found = re.fullmatch(r"Conn_01x(\d\d)(_\w+)?", str(name))
    if lib.startswith("Connector") and found and int(found[1]):
        return [(str(n), f"Pin_{n}") for n in range(1, int(found[1]) + 1)], "J"
    raise ScriptError(
        f'openform has no part "{name}" from a library "{lib}". Take a piece of the project with '
        'Part("project", "its name"), or describe the part: Part(name="BME280", tool=SKIDL, ref="U2", '
        'pins=[Pin(num="1", name="VCC", func=Pin.types.PWRIN), ...]).'
    )


class _One:
    """A library with the one part that was asked for."""

    def __init__(self, part):
        self.part = part

    def __getitem__(self, _):
        return self.part


def _template(name, pins, prefix):
    made = [skidl.Pin(num=num, name=label, func=_KINDS.PASSIVE) for num, label in pins]
    return _One(skidl.Part(name=name, tool=skidl.SKIDL, dest=skidl.TEMPLATE, ref_prefix=prefix, pins=made))


def _of_project(piece):
    """A label that is a number is the pin's number, so that a script can take a row of them, such as plug[1:4]."""
    labels = [pin["label"] for pin in piece["pins"]]
    pins = [
        (label if label.isdigit() and labels.count(label) == 1 else f"pin_{n + 1}", label)
        for n, label in enumerate(labels)
    ]
    return _template(piece["name"], pins, "U")


def _piece(name):
    found = [n for n, piece in enumerate(_pieces) if name in (piece["name"], piece["id"])]
    if len(found) == 1:
        return found[0]
    if found:
        raise ScriptError(f'The project has several pieces called "{name}". Use the id of the one that you mean.')
    names = ", ".join(piece["name"] for piece in _pieces[:40]) or "none"
    raise ScriptError(f'The project has no piece "{name}" with pins. It has: {names}.')


_make, _copy = skidl.Part.__init__, skidl.Part.copy


def _init(self, lib=None, name=None, *rest, **more):
    piece = None
    if isinstance(lib, str) and lib == "project":
        piece = _piece(name)
        lib = _of_project(_pieces[piece])
        # So a mistake names it, and what SKiDL counts itself takes another name.
        more["ref"] = _pieces[piece]["name"]
    elif isinstance(lib, str):
        lib = _template(name, *_described(lib, name))
    _make(self, lib, name, *rest, **more)
    self._piece = piece
    self._named = bool(more.get("ref"))


def _copied(self, num_copies=None, *rest, **more):
    if getattr(self, "_piece", None) is not None:
        raise ScriptError(
            f'"{_pieces[self._piece]["name"]}" is one piece of the project and cannot be copied. '
            'Take each piece by its own name with Part("project", ...).'
        )
    made = _copy(self, num_copies, *rest, **more)
    for one in made if isinstance(made, list) else [made]:
        one._piece = None
        one._named = bool(more.get("ref"))
    return made


_get = skidl.Part.get_pins


def _exactly(self, name):
    """The numbers of the pins that a script means by the label, or else by the id or the number."""
    labelled = [pin.num for pin in self.pins if pin.name == name]
    piece = getattr(self, "_piece", None)
    ids = [pin.num if piece is None else pin["id"] for pin in (self.pins if piece is None else _pieces[piece]["pins"])]
    return labelled or [pin.num for pin, own in zip(self.pins, ids) if name in (own, str(pin.num))][:1]


def _several(name):
    """What SKiDL lets one text say: "D0 D1", "D0,D1" and "D[0:3]"."""
    for one in re.split(r"[\s,;]+", name.strip()):
        row = re.fullmatch(r"(.*)\[(\d{1,3}):(\d{1,3})\](.*)", one)
        if not row:
            yield one
            continue
        first, last = int(row[2]), int(row[3])
        step = 1 if first <= last else -1
        yield from (f"{row[1]}{n}{row[4]}" for n in range(first, last + step, step))


def _pins(self, *wanted, **more):
    """SKiDL alone takes a and A for one, and "Short leg" for two pins. A piece of the project is only found exactly."""
    ours = getattr(self, "_piece", None) is not None
    if wanted and not more and all(isinstance(w, (str, int)) for w in wanted):
        exact = []
        for name in map(str, wanted):
            exact += [_exactly(self, name)] if _exactly(self, name) else [_exactly(self, one) for one in _several(name)]
        if all(exact):
            return _get(self, *[num for nums in exact for num in nums], only_search_numbers=True)
        if ours:
            raise _no_pin(self, wanted)
    try:
        return _get(self, *wanted, **more)
    except ScriptError:
        pass
    raise _no_pin(self, wanted)


def _no_pin(self, wanted):
    have = ", ".join(str(pin.num) if pin.name == "~" else str(pin.name) for pin in self.pins[:60])
    return ScriptError(f"{self.ref} has no pin {', '.join(map(str, wanted))}. Its pins are: {have}.")


skidl.Part.__init__ = _init
skidl.Part.get_pins = skidl.Part.__getitem__ = _pins
skidl.Part.copy = skidl.Part.__call__ = _copied


def _role(pin, label):
    if _GROUND.fullmatch(label) and pin.func in (_KINDS.PWRIN, _KINDS.UNSPEC, _KINDS.PASSIVE):
        return "ground"
    return _ROLES.get(pin.func, "passive")


def _part(part):
    pins = []
    for pin in part.pins:
        label = str(pin.name or "")
        label = str(pin.num) if label in ("", "~") else label
        pins.append({"num": str(pin.num), "label": label, "role": _role(pin, label)})
    value = getattr(part, "value", None)
    return {
        "name": str(part.name),
        "ref": str(part.ref),
        "named": part._named,
        "value": "" if value is None or str(value) in ("", str(part.name)) else str(value),
        "pins": pins,
    }


def _do(code, tree, given):
    _pieces[:] = given
    _notes.clear()
    default_circuit.mini_reset()  # noqa: F821, SKiDL puts it among Python's own names
    default_circuit.no_files = True  # noqa: F821
    _run(tree)
    circuit = default_circuit  # noqa: F821
    # One piece can be taken twice, and is the same one. A part that is new counts on after the pieces.
    new = [part for part in circuit.parts if part._piece is None]
    places = {id(part): len(_pieces) + n for n, part in enumerate(new)}
    nets = []
    for net in circuit.get_nets():
        if isinstance(net, skidl.net.NCNet):
            continue
        pins = set()
        for pin in net.pins:
            part = pin.part
            place = places[id(part)] if part._piece is None else part._piece
            pins.add((place, next(n for n, own in enumerate(part.pins) if own is pin)))
        name = "" if net.name.startswith("N$") else str(net.name)
        # A piece that was taken twice can have one pin in two nets, which are then one.
        for other in [other for other in nets if other["pins"] & pins]:
            nets.remove(other)
            pins |= other["pins"]
            name = other["name"] or name
        nets.append({"name": name, "pins": pins})
    nets = [{"name": net["name"], "pins": sorted(net["pins"])} for net in nets if len(net["pins"]) > 1]
    nets.sort(key=lambda net: net["pins"])
    if not nets:
        raise ScriptError(
            "The script joins nothing. Join pins with a net, such as gnd = Net('GND') and then gnd += u1['GND'], r1['2']."
        )
    used = sorted({part._piece for part in circuit.parts if part._piece is not None})
    return json.dumps({"nets": nets, "parts": [_part(part) for part in new], "used": used, "notes": _notes[:20]})
