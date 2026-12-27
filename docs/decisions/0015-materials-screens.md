# 0015: The materials screens and the clash view

2026-12-27. App shell.

- **Adding a material copies it into the project.** The record keeps its figures, sources and licences, so a later library cannot change a weight already worked out.
- **Weighing puts the figure on the part.** The core marks which material and shape it was made for, so changing either sets it aside, and changing back brings it back. For a solid part the user may also keep a copy of the material with the density it gives. The general material is never changed.
- **A datasheet figure is kept only when ticked,** and one with a doubt only after the user says they checked it. A figure read in two ways can be kept in one.
- **The screens work weights out themselves** with `@openform/materials`, because the core has no command for a mass report ([0006](0006-materials-and-weight.md)).
- **The library loads when the Materials panel is first shown.**
- **A clash is tinted red and named in words** on the view. Pieces are coloured by the kind of material they are made of; bought parts and unknown ones are grey.
