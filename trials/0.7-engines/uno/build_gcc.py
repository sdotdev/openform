"""Build native AVR compiler programs from GNU sources (for hosts Arduino does not cover).

    python trials/0.7-engines/uno/build_gcc.py

Only the host programs are built (gcc, cc1, lto1, as, ld, ar ...). The AVR target
libraries and headers stay the official Arduino ones, so the code that ends up on
the chip comes from the same libc and libgcc. Same GCC (7.3.0) and binutils (2.26)
releases as Arduino's toolchain; Arduino's build also carries Atmel's patches,
which add newer chips and are not applied here.

Prints the install prefix. Pass it to run.py as NATIVE_TOOLCHAIN=<prefix>.
"""
import os
import platform
import shutil
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "common"))
import engine  # noqa: E402

GNU = "https://ftp.gnu.org/gnu/"
# Each tarball's GNU signature was checked against gnu-keyring.gpg when these were pinned.
SOURCES = {
    "gmp": ("gmp/gmp-6.3.0.tar.xz",
            "a3c2b80201b89e68616f4ad30bc66aee4927c3ce50e33929ca819d5c43538898"),
    "mpfr": ("mpfr/mpfr-4.2.1.tar.xz",
             "277807353a6726978996945af13e52829e3abd7a9a5b7fb2793894e18f1fcbb2"),
    "mpc": ("mpc/mpc-1.3.1.tar.gz",
            "ab642492f5cf882b74aa0cb730cd410a81edcdbec895183ce930e706c1c759b8"),
    "binutils": ("binutils/binutils-2.26.1.tar.bz2",
                 "39c346c87aa4fb14b2f786560aec1d29411b6ec34dce3fe7309fe3dd56949fd8"),
    "gcc": ("gcc/gcc-7.3.0/gcc-7.3.0.tar.xz",
            "832ca6ae04636adbb430e865a1451adf6979ab44ca1c8374f61fba65645ce15c"),
}
DARWIN_ARM_PATCH = """
# openform: GCC 7 has no host hooks for Apple silicon; use the portable defaults.
case ${host} in
  aarch64-*-darwin* | arm64-*-darwin*) out_host_hook_obj=host-default.o; host_xmake_file= ;;
esac
"""


def run(args, cwd, env, log):
    print("$", " ".join(args), f"(in {cwd.name})", flush=True)
    with open(log, "a") as out:
        code = subprocess.run(args, cwd=cwd, env=env, stdout=out, stderr=subprocess.STDOUT).returncode
    if code:
        print(Path(log).read_text(errors="replace")[-6000:])
        raise SystemExit(f"{args[0]} failed with {code}")


def main():
    work = engine.work_dir("uno-native")
    prefix, deps, log = work / "prefix", work / "deps", work / "build.log"
    mac = platform.system() == "Darwin"

    env = dict(os.environ, MAKEINFO="true")
    env["PATH"] = f"{prefix / 'bin'}{os.pathsep}{env['PATH']}"
    build = []
    if mac:
        env["MACOSX_DEPLOYMENT_TARGET"] = "12.0"
        quiet = "-Wno-implicit-function-declaration -Wno-implicit-int -Wno-int-conversion"
        env["CFLAGS"] = f"-O2 {quiet}"
        env["CXXFLAGS"] = "-O2 -std=gnu++11 -fbracket-depth=512"
        if platform.machine() == "arm64":
            build = ["--build=aarch64-apple-darwin20"]

    src = {}
    for name, (path, sha) in SOURCES.items():
        archive = engine.fetch(GNU + path, sha)
        engine.extract(archive, work / "src")
        src[name] = work / "src" / archive.name.split(".tar")[0]

    with open(src["gcc"] / "gcc/config.host", "a") as handle:
        handle.write(DARWIN_ARM_PATCH)

    jobs = f"-j{os.cpu_count() or 2}"

    def make(name, configure, targets):
        folder = work / "build" / name
        folder.mkdir(parents=True, exist_ok=True)
        run([str(src[name] / "configure"), *build, *configure], folder, env, log)
        run(["make", jobs], folder, env, log) if targets is None else \
            run(["make", jobs, targets[0]], folder, env, log)
        run(["make", "install" if targets is None else targets[1]], folder, env, log)

    static = [f"--prefix={deps}", "--disable-shared", "--enable-static"]
    make("gmp", static, None)
    make("mpfr", [*static, f"--with-gmp={deps}"], None)
    make("mpc", [*static, f"--with-gmp={deps}", f"--with-mpfr={deps}"], None)
    make("binutils", [f"--prefix={prefix}", "--target=avr", "--disable-nls", "--disable-werror",
                      "--with-system-zlib"], None)
    make("gcc", [f"--prefix={prefix}", "--target=avr", "--enable-languages=c,c++",
                 "--enable-fixed-point", "--disable-nls", "--disable-libssp", "--disable-libada",
                 "--disable-shared", "--with-avrlibc=yes", "--with-dwarf2", "--disable-doc",
                 "--without-isl", "--with-system-zlib", f"--with-gmp={deps}",
                 f"--with-mpfr={deps}", f"--with-mpc={deps}"], ("all-gcc", "install-gcc"))

    # Strip debug symbols, as the official builds do.
    for folder in ("bin", "avr/bin", "libexec/gcc/avr/7.3.0"):
        for file in (prefix / folder).iterdir():
            if file.is_file() and not file.is_symlink():
                subprocess.run(["strip", str(file)], env=env, stderr=subprocess.DEVNULL)
    shutil.rmtree(work / "build")
    shutil.rmtree(work / "src")
    print(prefix)


if __name__ == "__main__":
    main()
