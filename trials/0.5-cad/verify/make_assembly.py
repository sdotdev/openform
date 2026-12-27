"""make_assembly.py <fixtures folder>: writes two assemblies with CadQuery.

assembly-named.step has two named, coloured, placed parts.
assembly-nested.step uses one sub-assembly twice, once moved and once also turned 90 degrees.
"""
import sys
import cadquery as cq
a = cq.Assembly(name="desk_arm_test")
a.add(cq.Workplane().box(20, 10, 5), name="servo_bracket", color=cq.Color(1, 0, 0))
a.add(cq.Workplane().box(8, 8, 8), name="servo_body", color=cq.Color(0, 0, 1), loc=cq.Location(cq.Vector(30, 0, 0)))
a.export(sys.argv[1] + "/assembly-named.step")

sub = cq.Assembly(name="finger")
sub.add(cq.Workplane().box(4, 4, 4), name="tip", loc=cq.Location(cq.Vector(10, 0, 0)))
top = cq.Assembly(name="hand")
top.add(sub, name="left", loc=cq.Location(cq.Vector(0, 50, 0)))
top.add(sub, name="right", loc=cq.Location(cq.Vector(0, -50, 0), cq.Vector(0, 0, 1), 90))
top.export(sys.argv[1] + "/assembly-nested.step")
