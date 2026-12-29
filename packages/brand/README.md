# Brand

A product's mark and icon, its box outline at true size, and a label, as SVG, and the box as a PDF. Plain functions: nothing here reads or writes a file.

| To | Use |
| --- | --- |
| Check what a person chose | `brandProblem(brand)` |
| The mark or icon | `markSvg(brand, pixels)` |
| A box round the drawn pieces | `tuckBox(insideFor(size, gap), card)`, after `boxProblem` |
| The flat box with its print | `boxSvg(box, brand, facts)`, with layers `print`, `cut` and `fold` |
| A label | `labelSvg(brand, facts)` |
| The flat box as a PDF at true size | `sheetPdf(boxSvg(...))`, after `notInPdf` on its words |

`facts` hold only what the project really knows. openform draws no barcode and no certification or recycling mark.

The box is a straight tuck end: the two lids hang from the same panel and tuck in behind the front. Cut lines are solid and fold lines dashed ([how a dieline is drawn](https://madegooddesigns.com/packaging-dielines/), [the panels of a tuck end box](https://www.pack.ly/en/blog/post/dieline-tuck-end-box)). Neither page gives flap sizes, so those here are our own and the box has not been tried by folding it.
