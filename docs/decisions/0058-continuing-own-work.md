# 0058: Continuing work the user has already

31 December 2026. The owner asked that a person can bring 3D models, a hardware or software project, or anything like it, and carry on from there.

## Decided

- **The first screen takes files** (up to 100 MB each). They name the project if nothing was typed, are copied into `attachments/`, and STEP and STL files also become parts.
- **Any folder can become a project.** "Open a folder" on one without `openform.json` asks once, then adds openform's files beside what is there. Nothing of the user's is changed or written over: a folder with its own `brief.md`, or records where openform keeps them, is refused.
- **The AI reads first.** Its first request says to look through the project, write the brief and change nothing yet, as `/init` in Claude Code and the import steps of Dyad and Replit read before they act.
- **Such a folder is never deleted by openform.** `openform.json` says `theirs`, and the recent list only takes it off the list.
- A drive or the home folder is refused, as the AI works in the whole folder.
