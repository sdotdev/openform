# 0032: Files for other programs

28 December 2026. Package 4.4.

## Decided

- **Four kinds, each with what it is for:** STEP to go on in another CAD program, 3MF for a 3D printer, STL for a printer where 3MF does not work, and GLB to show the product. One part or the whole product, as designed.
- **Every file is read again before it is kept.** Its size and volume must be those of the parts, or the file is refused. That finds a fault in writing. It does not prove that another program reads the file, so the tests also open the files with other readers.
- **The app never says that a file is ready to print.** It says that it does not check whether a part can be printed or cut.
- **How fine:** triangles are at most 0.02 mm from the true surface for a printer and 0.1 mm for a picture. A part that would need more than 1,000,000 triangles is made coarser, and is refused when that takes more than 0.5 mm.
- **What is not in a file is named,** with the reason, when it is written. The name of the result says how many pieces are missing, so that it is still seen later. A part that is only triangles is never put into a STEP file, because it would look as exact as the others.
- **A file is a result of the project,** in the folder `exports`, of the kind `other`. It is made from the exact shapes, and for the product also from the place of each piece. So the core knows when it is out of date, and the screen names what has changed. A new name or colour does not make it out of date.
- **Writing the same thing again makes a new version of the same file.** Another part with the same name gets another file.
- **openform writes 3MF, STL, GLB and the colours in STEP itself.** The writer of the CAD library made colours in STEP too bright. `fflate` (MIT) packs the 3MF file.
- **At most 50 MB,** as for every file in a project.

## Measured

A ring of 1,000,000 triangles, written and read again, in Node on a computer with 4 cores: 3MF takes 12 s and the process reaches 0.9 GB, of which 0.4 GB is there before. STL takes 4 s and GLB 5 s, with 0.7 GB.

## Not chosen

- **A window to save anywhere.** The file lies in the project's folder, whose place is shown, and there it has versions and says when it is old.
- **Slicing for a printer.** That needs the printer and its material, and is another program's work.
- **DXF for a laser cutter.** It needs the flat outline of a sheet, and is not in this package.
