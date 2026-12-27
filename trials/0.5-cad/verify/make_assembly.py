"""Writes fixtures/assembly-named.step with CadQuery: two named, coloured, placed parts."""
import sys
import cadquery as cq
a = cq.Assembly(name="desk_arm_test")
a.add(cq.Workplane().box(20, 10, 5), name="servo_bracket", color=cq.Color(1, 0, 0))
a.add(cq.Workplane().box(8, 8, 8), name="servo_body", color=cq.Color(0, 0, 1), loc=cq.Location(cq.Vector(30, 0, 0)))
a.export(sys.argv[1])
