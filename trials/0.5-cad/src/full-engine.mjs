// Extra abilities that need the full engine (CAD_ENGINE=full). They call classes replicad's stock build leaves out.
import { cast, getOC } from "replicad";

/** Removes faces such as rounded edges and closes the gap, so the edge can be rebuilt at a new size. */
export function removeFaces(shape, faces) {
  const oc = getOC(), tool = new oc.BRepAlgoAPI_Defeaturing();
  tool.SetShape(shape.wrapped);
  for (const f of faces) tool.AddFaceToRemove(f.wrapped);
  tool.Build();
  if (!tool.IsDone()) throw new Error("the faces could not be removed");
  return cast(tool.Shape());
}

/** Reads part names and positions that the stock engine drops. */
export function readNamedParts(bytes) {
  const oc = getOC(), doc = new oc.TDocStd_Document(new oc.TCollection_ExtendedString("XmlOcaf", true));
  oc.FS.writeFile("/named.step", bytes);
  try {
    const reader = new oc.STEPCAFControl_Reader();
    reader.SetNameMode(true);
    reader.ReadFile("/named.step");
    if (!reader.Transfer(doc, new oc.Message_ProgressRange())) throw new Error("not a readable STEP file");
  } finally { oc.FS.unlink("/named.step"); }
  const T = oc.XCAFDoc_ShapeTool, out = [];
  const nameOf = (l) => {
    const { returnValue, anAttribute } = l.FindAttribute(oc.TDataStd_Name.GetID());
    return returnValue ? new oc.TCollection_AsciiString(anAttribute.Get(), 0).ToCString() : null;
  };
  const walk = (label, place) => { // place: where the assembly holding this label sits
    const kids = new oc.NCollection_Sequence_TDF_Label();
    if (T.GetComponents(label, kids, false)) {
      for (let i = 1; i <= kids.Length(); i++) {
        const ref = new oc.TDF_Label(), kid = kids.Value(i);
        if (T.GetReferredShape(kid, ref) && T.IsAssembly(ref)) walk(ref, place.Multiplied(T.GetLocation(kid)));
        else out.push({ name: nameOf(kid), shape: cast(T.GetShape(kid).Moved(place, false)) });
      }
    } else out.push({ name: nameOf(label), shape: cast(T.GetShape(label).Moved(place, false)) });
  };
  const roots = new oc.NCollection_Sequence_TDF_Label();
  oc.XCAFDoc_DocumentTool.ShapeTool(doc.Main()).GetFreeShapes(roots);
  for (let i = 1; i <= roots.Length(); i++) walk(roots.Value(i), new oc.TopLoc_Location());
  return out;
}
