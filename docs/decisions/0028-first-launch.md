# 0028: The first launch, and the example that comes with openform

27 December 2026. **Status:** decided.

## Decision

- **One click opens a working product.** Under "What do you want to make?" stands a card with the desk arm. Its run, the clash with the lid and "Find a fix" work without an account, a download or the internet. Whoever has opened projects before sees those above it.
- **The example is inside the program.** It is 0.3 MB, so it is compiled into the core. There is no file beside the app that an installer could forget or a user could change, and it is the same on all three systems.
- **What opens is the user's own copy.** `create_example` makes an ordinary project with an id of its own, in the folder where new projects go. It takes the first free name: "Desk arm", then "Desk arm 2". So another click never touches an earlier copy, or a folder of the user's with the same name. A copy that was cut short is finished when it is opened, or its place is used again.
- **It never pretends.** The project that the tests use has invented datasheets, measurements and reports. The shipped one, `crates/core/src/example/desk-arm`, has the same shapes, wires and firmware, and tests hold the two equal in those. Its materials come from openform's library with their sources. The places of the Uno's pins come from KiCad's footprint of the board, and each names it with its licence. Every other figure is an estimate and says that it was chosen for the example.
- **The clash stays in it.** Finding and repairing it is what the example is for.

## Limits

- The firmware holds code of Arduino's libraries under the LGPL. The licences in Settings name them and say where their source is, and the sketch comes with the example.
- On Linux the whole-app tests run in a network without a way out. On GitHub's Windows machines the firewall stops the app and its web view. macOS has no such switch for one program, so there the same tests only show that no account is needed.
- Each click makes another copy of 0.7 MB. openform never removes one by itself.
