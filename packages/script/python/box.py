# What every script runs in: Pyodide, in a worker without network, page or files of the user. After this comes the file
# for the kind of script, shapes.py or circuit.py. It says what is imported, and gives `_do(code, tree, given)`.
import ast
import json
import sys
import time
import types
from importlib.machinery import ModuleSpec


class ScriptError(Exception):
    """What is wrong with the script, in words for the one who wrote it."""


class _Missing(type):
    def __getattr__(cls, name):
        if name.startswith("__"):
            raise AttributeError(name)
        return _missing(f"{cls._name}.{name}")


def _missing(name):
    def refuse(*_, **__):
        raise ScriptError(f"{name} is not in openform.")

    return _Missing("Missing", (), {"_name": name, "__init__": refuse, "__module__": __name__})


class _MissingModule(types.ModuleType):
    def __getattr__(self, name):
        if name.startswith("__"):
            raise AttributeError(name)
        return _missing(f"{self.__name__}.{name}")


class _Finder:
    """Stands in for what the libraries import and openform does not ship. Using it says so, importing it does not hurt."""

    NAMES = {"IPython", "requests"}
    # What a stand-in is filled with, by its name.
    FILL = {}

    def find_spec(self, name, path, target=None):
        steps = name.split(".")
        ours = any(".".join(steps[: n + 1]) in self.NAMES for n in range(len(steps)))
        return ModuleSpec(name, self, is_package=True) if ours else None

    def create_module(self, spec):
        return _MissingModule(spec.name)

    def exec_module(self, module):
        module.__path__ = []
        module.__dict__.update(self.FILL.get(module.__name__, dict)())


def _nothing(*_, **__):
    return None


sys.meta_path.append(_Finder())


# The name that a script has in here, by which a mistake finds its line.
SCRIPT = "script.py"


def _line(error):
    while error:
        if isinstance(error, SyntaxError) and error.filename == SCRIPT:
            return error.lineno
        at, line = error.__traceback__, None
        while at:
            if at.tb_frame.f_code.co_filename == SCRIPT:
                line = at.tb_lineno
            at = at.tb_next
        if line:
            return line
        error = error.__cause__ or error.__context__
    return None


_turns = 0


def _breathe(*_):
    """WebKit cannot end a worker while WebAssembly runs. Asking for the time steps out of it, and there it can."""
    global _turns
    _turns += 1
    if _turns % 256 == 0:
        time.monotonic()


sys.monitoring.use_tool_id(4, "openform")
sys.monitoring.register_callback(4, sys.monitoring.events.JUMP, _breathe)


def _watch(code):
    """Every turn of a loop in the script, and in what it defines, is a chance to stop it."""
    sys.monitoring.set_local_events(4, code, sys.monitoring.events.JUMP)
    for inner in code.co_consts:
        if isinstance(inner, types.CodeType):
            _watch(inner)
    return code


def _run(tree):
    """Runs the script, and gives the names that it left."""
    names = {"__name__": "__main__", "__file__": SCRIPT}
    exec(_watch(compile(tree, SCRIPT, "exec", dont_inherit=True)), names)
    return names


# The frame lets no longer answer through (frame.html).
MOST_LETTERS = 49_000_000


def run(asked):
    """Takes JSON. What it gives is checked again outside, because a script can change anything in here."""
    asked = json.loads(asked)
    try:
        return _do(asked["code"], ast.parse(asked["code"], SCRIPT), asked["given"])
    except MemoryError:
        return json.dumps({"problem": "it needs more memory than a script may have", "line": None})
    except (Exception, SystemExit) as error:
        said = str(error).strip() or "it gave no reason"
        kind = "" if isinstance(error, ScriptError) else f"{type(error).__name__}: "
        return json.dumps({"problem": (kind + said)[:1000], "line": _line(error)})


def close():
    """
    Called when the libraries are there. A script has no use for the browser. The policy of the frame is what keeps it
    from the network, and not this. But memory taken through the browser has no limit, so the plain ways to it go.
    """
    browser = set("js pyodide pyodide_js _pyodide _pyodide_core ctypes _ctypes".split())
    _Finder.NAMES |= browser
    ours = next(finder for finder in sys.meta_path if isinstance(finder, _Finder))
    others = [f for f in sys.meta_path if f is not ours and type(f).__name__ != "JsFinder"]
    sys.meta_path[:] = [ours] + others
    for name in [n for n in sys.modules if n.split(".")[0] in browser]:
        del sys.modules[name]
