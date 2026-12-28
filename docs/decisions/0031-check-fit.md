# 0031: Checking how the pieces fit

28 December 2026. Package 4.4.

## Decided

- **Exact solids are compared, never triangles or the simpler shapes for contact.** They come from the user's STEP file, or from the STEP file that a part's code gave. A part that is only triangles (STL) is named as not checked.
- **Each pair gets one of four answers:** they overlap, with the shared volume, how thick it is and where. They touch. They are apart, with the gap. Or they could not be compared, with the reason. The app never says that something "fits".
- **0.001 mm is a touch.** Closer than that, or in each other by less, counts as touching. The known cases in `packages/cad/tests/fit.test.ts` are right to 0.00005 mm: a pin in a hole, a pin that is too thick, faces and edges that meet, turned pieces, a piece in a hollow, a part in inches, and balls.
- **Every answer gets a second opinion.** A CAD engine can fail without saying so, and hand back "nothing shared" for two solids that are in each other. So:
  1. What two solids share and what is left of the first must make up the first again.
  2. Manifold, which openform has already, works out the gap and the shared volume again on triangles that are 0.01 mm from the surface.

  Where they differ by more than the triangles explain, the pair is "not checked". A test makes the engine fail in each of these ways.
- **Pairs whose boxes are more than 5 mm apart are only counted.** The report says how many.
- **What was not checked is always there:** pieces without an exact shape or a place, joints at any other angle than the one drawn, and how far a printer or a cutter is off. The last is there also when nothing else is.
- **An overlap is not called a mistake.** It may be a press fit, and only a person knows.
- **The check runs when the user asks, and can be stopped.** The answer is a result of the project of the kind `test_report`, in `checks/fit.json`. It is made from the place of each piece and the exact shape of each part, so the core knows when it is out of date, and the screen names what has changed. In a project that is only read it runs too, and is not saved.
- **It stands under the model, where one pair can be lit.** It takes the place of the picked piece, because both would leave no room for the picture.

## Measured

In Node on a computer with 4 cores: 100 pieces that touch in a row take 4 s. Six copies of a NIST part with 139 faces, all but one pair in each other, take 14 s for 15 pairs and 0.6 GB for the whole process. A check is stopped after 15 minutes.

## Not chosen

- **Saying which overlap is a press fit** from the size of it. That would be a guess.
- **Checking all angles of a joint.** The run shows contact while a joint moves, with the simpler shapes. Exact shapes at every angle would take minutes.
- **Checking by itself after each change.** It would hold up the engine while the user changes a size.
