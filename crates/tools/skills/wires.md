# Tidying wires

openform draws every wire of the project in the Model view, from pin to pin. A wire with no way
given arcs through the air. The aim is as little wire in sight as the product allows.

1. Run "overview" and "look" first. Say which wires are in sight.
2. Make the wires short: move parts that are wired together near each other, and pick the board pin
   nearest to where the wire comes from when the program can use it. Change the program to match.
3. Make somewhere to hide the rest. Hollow out the plate or floor the parts stand on into a tray
   with a channel, make a hollow arm or leg, or add an enclosure around the electronics. Change the
   part's shape with "save_shape". Cut a hole where each wire goes in and comes out. Keep walls at
   least 1.5 mm thick, a channel at least 4 mm wide, and room to get the board in and out: add a lid
   as its own part if the space is closed.
4. Make sure a person can get the wires in after printing. A jumper's end is a plug about
   2.6 x 2.6 x 14 mm, and a servo's is 2.6 x 7.8 x 14 mm: every hole a wire passes through is at
   least 4 x 4 mm (servo: 4 x 9 mm) with room behind it for the wire to bend. Prefer a groove
   open from outside, which a wire is laid into, over a closed tunnel. Never close a tunnel that
   turns a corner or is longer than 30 mm. To close a space, split the part in two that clip
   together: a lid or cover with two or more bendy clips that catch on a ledge, 0.25 mm clearance,
   each clip printed lying flat, or screws where clips will not hold. Nothing is glued shut over a
   wire.
5. Write the build steps (or fix the ones there) in the order a person can do them: print,
   thread each wire through its holes before its part is fixed down, plug it in, then clip the
   cover on. Name the clips and holes in the words of the step. openform shows each step's jumper
   lengths from the route, so list the step's wires in "wires" and write no lengths yourself.
6. Lead each wire through that space: in its file in wires/, add "via", a list of points [x, y, z]
   in mm in the same coordinates as "at_mm" in instances/. The wire runs straight from its first
   pin through the points to its second, so put a point at each hole and each corner, and no
   segment through a solid part. Leave a wire that moves with a joint some slack at the joint.
7. Run "run" if the product moves: a problem about a wire means it is pulled, caught or wound up
   on the way, so change the route and run again. A wire never crosses a joint that turns round and
   round unless it goes through a slip ring.
8. Run "check", then "look" for the shapes. "look" does not draw wires, so check the route by
   numbers: every point and segment against the "box_mm" of each piece in "overview".

End by saying which wires are hidden, where, which are still in sight and why, and ask the user to check the wires
in the Model view with "See through". "via" is only
the drawn route: say that nobody has measured wire lengths or tried it on the real thing. Move
the points again when you later move a part, as they do not follow it.
