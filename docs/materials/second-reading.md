# 2.8 second reading: materials library

**All 110 values checked are right: every one of the 88 densities, and 22 of the 110 other values. None is wrong, and every source opened.** Eight carry a test condition that the cited page does not state. Two licences need the owner's or a lawyer's eye before release.

Points 1 to 5 below were corrected in the library right after this reading. The tables show it as it was read.

Read on 27 December 2026 by someone other than the builder, against repository commit 5e81c95.

## How it was read

- Every density. Then 20% of the other 110 known values, drawn with Python `random.seed(20261227)` and `random.sample(range(110), 22)`, in the order of `entries.json` with densities left out.
- Each source was downloaded and its page read. Scanned tables (NBS Circular 447, NBS Monograph 132, table 3 of NBSIR 85-3223) were read as pictures. The other NBSIR pages were read from the scan's text, and each agrees, after rounding, with the lb/ft³ figure printed beside it.
- The library was run, and each converted figure and range compared with one worked out separately. All 110 agree.
- `hard-resin`: the journal's site showed a robot check, so the published version was read from [the University of Sheffield's copy](https://eprints.whiterose.ac.uk/id/eprint/215703/).
- NASA's handbook was read from the full text NASA publishes beside the PDF, not the PDF itself.
- The Open Filament Database figures were worked out again from its complete download.

## To fix or decide

No figure needs to change.

1. **"Room temperature" is not on the page** for seven densities from table 2 of NBSIR 85-3223: brick, both plasterboards, acrylic, PVC, solid polystyrene and polystyrene foam. The temperatures there belong to the conductivity and heat columns. Say "with no temperature", as the steel entry does. Table 3 does say room temperature, so its four entries are fine.
2. **Zinc stiffness** says "It varies with how the metal was worked". Table 67 does not say that. Cite where it is from, or remove it.
3. Both plasterboard entries say "another work". The page cites two, references 17 and 19.
4. Longleaf pine is also found as "pitch pine". In table 5–3a, pitch pine is a separate wood with a specific gravity of 0.52, not 0.59. Remove that name.
5. Beryllium copper is for rod and bar in condition TF00. The conditions should say so.
6. Many ranges cover only rounding, such as 8,018 ± 0.5 kg/m³ for stainless 304. The library says so, but a real piece will differ by more.

## Densities (88)

| Value | Library says, and its converted range | Source says | Verdict | Where |
| --- | --- | --- | --- | --- |
| steel-structural: density | 7850 kg/m³ → 7,850 kg/m³ [7,845 to 7,855] | 7850 kg/m³ (490 pcf), "Steel", ref. 22, no temperature | right | nbsir-3223, table 2, page 16 |
| steel-1025: density | 0.284 lb/in³ → 7,861.09 kg/m³ [7,847.25 to 7,874.93] | 0.284 lb/in³ | right | dod-5j, table 2.2.1.0(b), page 2-8 |
| steel-4130: density | 0.283 lb/in³ → 7,833.41 kg/m³ [7,819.57 to 7,847.25] | 0.283 lb/in³ | right | dod-5j, table 2.3.1.0(g1), page 2-24 |
| stainless-301: density | 0.286 lb/in³ → 7,916.45 kg/m³ [7,902.61 to 7,930.29] | 0.286 lb/in³ | right | dod-5j, table 2.7.1.0(b), page 2-223 |
| stainless-304: density | 8,018 kg/m³ → 8,018 kg/m³ [8,017.5 to 8,018.5] | 8,018 kg/m³ | right | nasa-snp, section 5.1.1, room temperature table, page 229 |
| stainless-347: density | 7,959 kg/m³ → 7,959 kg/m³ [7,958.5 to 7,959.5] | 7,959 kg/m³, "Theoretical Density" | right | nasa-snp, section 5.1.2, room temperature table, page 251 |
| stainless-17-4ph: density | 0.283 (0.282–0.284) lb/in³ → 7,833.41 kg/m³ [7,805.73 to 7,861.09] | 0.282 (H900), 0.283 (H1075), 0.284 (H1150) lb/in³ | right | dod-5j, table 2.6.9.0(b), page 2-197 |
| al-2024: density | 0.100 lb/in³ → 2,767.99 kg/m³ [2,754.15 to 2,781.83] | 0.100 lb/in³ | right | dod-5j, table 3.2.3.0(b1), page 3-71 |
| al-5052: density | 0.097 lb/in³ → 2,684.95 kg/m³ [2,671.11 to 2,698.79] | 0.097 lb/in³ | right | dod-5j, table 3.5.1.0(b1), page 3-220 |
| al-5083: density | 0.096 lb/in³ → 2,657.27 kg/m³ [2,643.43 to 2,671.11] | 0.096 lb/in³ | right | dod-5j, table 3.5.2.0(b), page 3-232 |
| al-6061: density | 0.098 lb/in³ → 2,712.63 kg/m³ [2,698.79 to 2,726.47] | 0.098 lb/in³, sheet; the plate table (b2) agrees | right | dod-5j, table 3.6.2.0(b1), page 3-264 |
| al-7075: density | 2,800 kg/m³ → 2,800 kg/m³ [2,750 to 2,850] | 2,800 kg/m³ | right | nasa-snp, section 1.1.1, room temperature table, page 2 |
| al-356: density | 0.097 lb/in³ → 2,684.95 kg/m³ [2,671.11 to 2,698.79] | 0.097 lb/in³, 356.0 castings | right | dod-5j, table 3.9.4.0(b), page 3-504 |
| magnesium-az31b: density | 0.0639 lb/in³ → 1,768.75 kg/m³ [1,767.36 to 1,770.13] | 0.0639 lb/in³ | right | dod-5j, table 4.2.1.0(b), page 4-7 |
| titanium-pure: density | 0.163 lb/in³ → 4,511.82 kg/m³ [4,497.98 to 4,525.66] | 0.163 lb/in³, commercially pure | right | dod-5j, table 5.2.1.0(b), page 5-7 |
| titanium-6al-4v: density | 4,430 kg/m³ → 4,430 kg/m³ [4,425 to 4,435] | 4,430 kg/m³ | right | nasa-snp, section 1.2.1, room temperature table, page 18 |
| inconel-718: density | 8,220 kg/m³ → 8,220 kg/m³ [8,215 to 8,225] | 8,220 kg/m³, "Theoretical Density" | right | nasa-snp, section 2.1.1, room temperature table, page 34 |
| tungsten: density | 19,250 kg/m³ → 19,250 kg/m³ [19,245 to 19,255] | 19,250 kg/m³, "Theoretical Density" | right | nasa-snp, section 3.2.1, room temperature table, page 137 |
| bronze-c86500: density | 0.301 lb/in³ → 8,331.65 kg/m³ [8,317.81 to 8,345.49] | 0.301 lb/in³; sand and centrifugal casting, as cast | right | dod-5j, table 7.3.1.0(c), page 7-10 |
| beryllium-copper-c17200: density | 0.298 lb/in³ → 8,248.61 kg/m³ [8,234.77 to 8,262.45] | 0.298 lb/in³; rod and bar, TF00 (form and condition not in the library) | right | dod-5j, table 7.3.2.0(d), page 7-15 |
| copper: density | 8.96 g/cm³ → 8,960 kg/m³ [8,955 to 8,965] | 8.96 g/cm³ | right | nbs-447, table 67, pages 459–460 |
| nickel: density | 8.9 g/cm³ → 8,900 kg/m³ [8,850 to 8,950] | 8.9 g/cm³ | right | nbs-447, table 67, pages 459–460 |
| zinc: density | 7.14 g/cm³ → 7,140 kg/m³ [7,135 to 7,145] | 7.14 g/cm³ | right | nbs-447, table 67, pages 459–460 |
| tin: density | 7.30 g/cm³ → 7,300 kg/m³ [7,295 to 7,305] | 7.30 g/cm³ | right | nbs-447, table 67, pages 459–460 |
| lead: density | 11.34 g/cm³ → 11,340 kg/m³ [11,335 to 11,345] | 11.34 g/cm³ | right | nbs-447, table 67, pages 459–460 |
| red-alder: density | 0.41 specific gravity → 459.2 kg/m³ [367.36 to 551.04] | Alder, red, 12%: 0.41 specific gravity; ovendry weight, volume at 12%; variation 10% (table 5–6) | right | fpl-190, table 5–3a, pages 5–4 to 5–8 |
| white-ash: density | 0.60 specific gravity → 672 kg/m³ [537.6 to 806.4] | Ash, White, 12%: 0.60 specific gravity; ovendry weight, volume at 12%; variation 10% (table 5–6) | right | fpl-190, table 5–3a, pages 5–4 to 5–8 |
| beech: density | 0.64 specific gravity → 716.8 kg/m³ [573.44 to 860.16] | Beech, American, 12%: 0.64 specific gravity; ovendry weight, volume at 12%; variation 10% (table 5–6) | right | fpl-190, table 5–3a, pages 5–4 to 5–8 |
| yellow-birch: density | 0.62 specific gravity → 694.4 kg/m³ [555.52 to 833.28] | Birch, Yellow, 12%: 0.62 specific gravity; ovendry weight, volume at 12%; variation 10% (table 5–6) | right | fpl-190, table 5–3a, pages 5–4 to 5–8 |
| black-cherry: density | 0.50 specific gravity → 560 kg/m³ [448 to 672] | Cherry, black, 12%: 0.50 specific gravity; ovendry weight, volume at 12%; variation 10% (table 5–6) | right | fpl-190, table 5–3a, pages 5–4 to 5–8 |
| sugar-maple: density | 0.63 specific gravity → 705.6 kg/m³ [564.48 to 846.72] | Maple, Sugar, 12%: 0.63 specific gravity; ovendry weight, volume at 12%; variation 10% (table 5–6) | right | fpl-190, table 5–3a, pages 5–4 to 5–8 |
| red-oak: density | 0.63 specific gravity → 705.6 kg/m³ [564.48 to 846.72] | Oak, red: Northern red, 12%: 0.63 specific gravity; ovendry weight, volume at 12%; variation 10% (table 5–6) | right | fpl-190, table 5–3a, pages 5–4 to 5–8 |
| white-oak: density | 0.68 specific gravity → 761.6 kg/m³ [609.28 to 913.92] | Oak, white: White, 12%: 0.68 specific gravity; ovendry weight, volume at 12%; variation 10% (table 5–6) | right | fpl-190, table 5–3a, pages 5–4 to 5–8 |
| walnut: density | 0.55 specific gravity → 616 kg/m³ [492.8 to 739.2] | Walnut, black, 12%: 0.55 specific gravity; ovendry weight, volume at 12%; variation 10% (table 5–6) | right | fpl-190, table 5–3a, pages 5–4 to 5–8 |
| yellow-poplar: density | 0.42 specific gravity → 470.4 kg/m³ [376.32 to 564.48] | Yellow-poplar, 12%: 0.42 specific gravity; ovendry weight, volume at 12%; variation 10% (table 5–6) | right | fpl-190, table 5–3a, pages 5–4 to 5–8 |
| red-cedar: density | 0.32 specific gravity → 358.4 kg/m³ [286.72 to 430.08] | Cedar: Western redcedar, 12%: 0.32 specific gravity; ovendry weight, volume at 12%; variation 10% (table 5–6) | right | fpl-190, table 5–3a, pages 5–4 to 5–8 |
| douglas-fir: density | 0.48 specific gravity → 537.6 kg/m³ [430.08 to 645.12] | Douglas-fir: Coast, 12%: 0.48 specific gravity; ovendry weight, volume at 12%; variation 10% (table 5–6) | right | fpl-190, table 5–3a, pages 5–4 to 5–8 |
| white-pine: density | 0.35 specific gravity → 392 kg/m³ [313.6 to 470.4] | Pine: Eastern white, 12%: 0.35 specific gravity; ovendry weight, volume at 12%; variation 10% (table 5–6) | right | fpl-190, table 5–3a, pages 5–4 to 5–8 |
| longleaf-pine: density | 0.59 specific gravity → 660.8 kg/m³ [528.64 to 792.96] | Pine: Longleaf, 12%: 0.59 specific gravity; ovendry weight, volume at 12%; variation 10% (table 5–6) | right | fpl-190, table 5–3a, pages 5–4 to 5–8 |
| redwood: density | 0.40 specific gravity → 448 kg/m³ [358.4 to 537.6] | Redwood: Old-growth, 12%: 0.40 specific gravity; ovendry weight, volume at 12%; variation 10% (table 5–6) | right | fpl-190, table 5–3a, pages 5–4 to 5–8 |
| sitka-spruce: density | 0.40 specific gravity → 448 kg/m³ [358.4 to 537.6] | Spruce: Sitka, 12%: 0.40 specific gravity; ovendry weight, volume at 12%; variation 10% (table 5–6) | right | fpl-190, table 5–3a, pages 5–4 to 5–8 |
| balsa: density | 0.16 specific gravity, green → 160 kg/m³ [128 to 192] | 0.16, row "Green"; no 12% figure given | right | fpl-190, table 5–5a, page 5–18 |
| plywood: density | 0.4–0.6 specific gravity, dry → 500 kg/m³ [400 to 600] | 0.4–0.6 specific gravity, dry | right | fpl-190, table 12–1, page 12–2 |
| osb: density | 0.5–0.8 specific gravity, dry → 650 kg/m³ [500 to 800] | 0.5–0.8 specific gravity, dry | right | fpl-190, table 12–1, page 12–2 |
| mdf: density | 0.7–0.9 specific gravity, dry → 800 kg/m³ [700 to 900] | 0.7–0.9 specific gravity, dry | right | fpl-190, table 12–1, page 12–2 |
| particleboard: density | 0.6–0.8 specific gravity, dry → 700 kg/m³ [600 to 800] | 0.6–0.8 specific gravity, dry | right | fpl-190, table 12–1, page 12–2 |
| hardboard: density | 0.9–1.0 specific gravity, dry → 950 kg/m³ [900 to 1,000] | 0.9–1.0 specific gravity, dry | right | fpl-190, table 12–1, page 12–2 |
| concrete: density | 2200 kg/m³ → 2,200 kg/m³ [2,150 to 2,250] | 2200 kg/m³ (140 pcf), normal weight, refs 17, 18 | right | nbsir-3223, table 2, page 10 |
| brick: density | 1900 kg/m³ → 1,900 kg/m³ [1,850 to 1,950] | 1900 kg/m³ (120 pcf), clay brick (common), ref. 17 | right; condition not in source (item 1) | nbsir-3223, table 2, page 9 |
| plasterboard: density | 790 kg/m³ → 790 kg/m³ [785 to 795] | 790 kg/m³ (49 pcf), standard; refs 17 and 19, so two works, not one | right; condition not in source (item 1) | nbsir-3223, table 2, page 11 |
| plasterboard-type-x: density | 770 kg/m³ → 770 kg/m³ [765 to 775] | 770 kg/m³ (48 pcf), Type X; refs 17 and 19, so two works, not one | right; condition not in source (item 1) | nbsir-3223, table 2, page 11 |
| plaster: density | 1700 kg/m³ → 1,700 kg/m³ [1,650 to 1,750] | 1700 kg/m³, gypsum plaster | right | nbsir-3223, table 3, page 21 |
| mineral-wool: density | 50 kg/m³ → 50 kg/m³ [45 to 55] | 50 kg/m³, "Insulation (rock or glass fiber)" | right | nbsir-3223, table 3, page 21 |
| fibre-insulation-board: density | 240 kg/m³ → 240 kg/m³ [235 to 245] | 240 kg/m³, "Fiber insulation board (wood or cane)" | right | nbsir-3223, table 3, page 21 |
| glass: density | 2500 kg/m³ → 2,500 kg/m³ [2,450 to 2,550] | 2500 kg/m³, glass (soda-lime) | right | nbsir-3223, table 3, page 21 |
| glass-srm-1826b: density | 2548.668 ± 0.032 kg/m³ → 2,548.67 kg/m³ [2,548.64 to 2,548.7] | 2548.668 ± 0.032 kg/m³ at 20 °C, certified, about 95% confidence | right | srm-1826b, certificate, page 1 |
| glass-srm-1827b: density | 3593.800 ± 0.033 kg/m³ → 3,593.8 kg/m³ [3,593.77 to 3,593.83] | 3593.800 ± 0.033 kg/m³ at 20 °C, certified, about 95% confidence | right | srm-1827b, certificate, page 1 |
| acrylic: density | 1180 kg/m³ → 1,180 kg/m³ [1,175 to 1,185] | 1180 kg/m³ (74 pcf), polymethyl methacrylate, ref. 25 | right; condition not in source (item 1) | nbsir-3223, page 17 |
| pvc: density | 1400 kg/m³ → 1,400 kg/m³ [1,350 to 1,450] | 1400 kg/m³ (87 pcf), polyvinyl chloride, ref. 26. The page does not say "rigid" | right; condition not in source (item 1) | nbsir-3223, page 18 |
| polystyrene: density | 1050 kg/m³ → 1,050 kg/m³ [1,045 to 1,055] | 1050 kg/m³ (65 pcf), solid, ref. 26 | right; condition not in source (item 1) | nbsir-3223, page 19 |
| polystyrene-foam: density | 34 kg/m³ → 34 kg/m³ [33.5 to 34.5] | 34 kg/m³ (2 pcf), refs 17, 26 | right; condition not in source (item 1) | nbsir-3223, page 20 |
| ptfe: density | 2.1–2.3 g/cm³ → 2,200 kg/m³ [2,100 to 2,300] | 2.1–2.3 gm cm⁻³ at 295 K; crystallinity 45–98%. That crystallinity causes the density range is inferred, not stated | right | nbs-132, page 19 |
| pet: density | 1.38 g/cm³ → 1,380 kg/m³ [1,375 to 1,385] | 1.38 gm cm⁻³ at 295 K; crystallinity "Amorphous" | right | nbs-132, page 445 |
| polycarbonate: density | 1.2 g/cm³ → 1,200 kg/m³ [1,150 to 1,250] | ~1.2 gm cm⁻³ at 295 K | right | nbs-132, page 711 |
| pa6-oil: density | 1.14 g/cm³ → 1,140 kg/m³ [1,135 to 1,145] | 1.14 g/cm³ | right | filled-plastics, table 1 |
| pa6-mos2: density | 1.15 g/cm³ → 1,150 kg/m³ [1,145 to 1,155] | 1.15 g/cm³ | right | filled-plastics, table 1 |
| pom-al: density | 1.38 g/cm³ → 1,380 kg/m³ [1,375 to 1,385] | 1.38 g/cm³ | right | filled-plastics, table 1 |
| pet-ptfe: density | 1.6 g/cm³ → 1,600 kg/m³ [1,550 to 1,650] | 1.6 g/cm³ | right | filled-plastics, table 1 |
| ptfe-bronze: density | 3.8 g/cm³ → 3,800 kg/m³ [3,750 to 3,850] | 3.8 g/cm³ | right | filled-plastics, table 1 |
| ptfe-graphite: density | 2.15 g/cm³ → 2,150 kg/m³ [2,145 to 2,155] | 2.15 g/cm³ | right | filled-plastics, table 1 |
| rubber-nr-plate: density | 1.05 g/cm³ → 1,050 kg/m³ [1,045 to 1,055] | 1.05 g/cm³, NR; other characteristics are "provided by the supplier" | right | rubber-plates, table 3 |
| rubber-sbr-plate: density | 1.6 g/cm³ → 1,600 kg/m³ [1,550 to 1,650] | 1.6 g/cm³ | right | rubber-plates, table 3 |
| rubber-cr-plate: density | 1.5 g/cm³ → 1,500 kg/m³ [1,450 to 1,550] | 1.5 g/cm³ | right | rubber-plates, table 3 |
| pla: density | 1.24 (1.20–1.31) g/cm³ → 1,240 kg/m³ [1,200 to 1,310] | Worked out again from the 1,005 filaments from 160 brands: middle 1.24, 5% to 95% 1.2000–1.3100 g/cm³ | right | ofd, all.json, v2026.12.26 |
| petg: density | 1.27 (1.23–1.32) g/cm³ → 1,270 kg/m³ [1,230 to 1,320] | Worked out again from the 342 filaments from 118 brands: middle 1.27, 5% to 95% 1.2300–1.3200 g/cm³ | right | ofd, all.json, v2026.12.26 |
| abs-filament: density | 1.04 (1.03–1.15) g/cm³ → 1,040 kg/m³ [1,030 to 1,150] | Worked out again from the 172 filaments from 82 brands: middle 1.04, 5% to 95% 1.0300–1.1500 g/cm³ | right | ofd, all.json, v2026.12.26 |
| asa: density | 1.07 (1.04–1.16) g/cm³ → 1,070 kg/m³ [1,040 to 1,160] | Worked out again from the 132 filaments from 75 brands: middle 1.07, 5% to 95% 1.0400–1.1590 g/cm³ | right | ofd, all.json, v2026.12.26 |
| tpu: density | 1.21 (1.09–1.25) g/cm³ → 1,210 kg/m³ [1,090 to 1,250] | Worked out again from the 209 filaments from 77 brands: middle 1.21, 5% to 95% 1.0900–1.2500 g/cm³ | right | ofd, all.json, v2026.12.26 |
| pc-filament: density | 1.20 (1.08–1.32) g/cm³ → 1,200 kg/m³ [1,080 to 1,320] | Worked out again from the 58 filaments from 31 brands: middle 1.20, 5% to 95% 1.0800–1.3200 g/cm³ | right | ofd, all.json, v2026.12.26 |
| pa12-filament: density | 1.06 (1.01–1.24) g/cm³ → 1,060 kg/m³ [1,010 to 1,240] | Worked out again from the 54 filaments from 26 brands: middle 1.06, 5% to 95% 1.0100–1.2400 g/cm³ | right | ofd, all.json, v2026.12.26 |
| pa6-filament: density | 1.14 (1.03–1.34) g/cm³ → 1,140 kg/m³ [1,030 to 1,340] | Worked out again from the 80 filaments from 32 brands: middle 1.14, 5% to 95% 1.0290–1.3400 g/cm³ | right | ofd, all.json, v2026.12.26 |
| pp-filament: density | 0.90 (0.89–1.12) g/cm³ → 900 kg/m³ [890 to 1,120] | Worked out again from the 32 filaments from 21 brands: middle 0.90, 5% to 95% 0.8900–1.1200 g/cm³ | right | ofd, all.json, v2026.12.26 |
| hips: density | 1.04 (1.02–1.05) g/cm³ → 1,040 kg/m³ [1,020 to 1,050] | Worked out again from the 22 filaments from 16 brands: middle 1.04, 5% to 95% 1.0200–1.0500 g/cm³ | right | ofd, all.json, v2026.12.26 |
| pctg: density | 1.24 (1.23–1.31) g/cm³ → 1,240 kg/m³ [1,230 to 1,310] | Worked out again from the 28 filaments from 15 brands: middle 1.24, 5% to 95% 1.2300–1.3100 g/cm³ | right | ofd, all.json, v2026.12.26 |
| pva: density | 1.23 (1.16–1.29) g/cm³ → 1,230 kg/m³ [1,160 to 1,290] | Worked out again from the 25 filaments from 15 brands: middle 1.23, 5% to 95% 1.1620–1.2948 g/cm³ | right | ofd, all.json, v2026.12.26 |
| pla-prusament: density | 1.24 g/cm³ → 1,240 kg/m³ [1,235 to 1,245] | 1.24 g/cm³, table headed "data according to manufacturers" | right | vieweger, table 1 |
| resin-da2: density | 1.200 ± 0.002 g/cm³ → 1,200 kg/m³ [1,198 to 1,202] | Density, cured, 1.200 ± 0.002 g/cm³; text gives conversion 0.88 after post-cure | right | da2-resin, table 5 |
| resin-abs-like: density | 1.209 ± 0.001 g/cm³ → 1,209 kg/m³ [1,208 to 1,210] | 1.209±0.001 g/cm³, post-cured (1.207±0.001 as built). Dokuz Kimya Alias hard, ABS-like. 3 repetitions | right | hard-resin, page 7, post-cured samples |

## Other values (22 of 110)

| Value | Library says, and its converted range | Source says | Verdict | Where |
| --- | --- | --- | --- | --- |
| stainless-347: stiffness | 198.3 GPa → 198,300 MPa [198,250 to 198,350] | 198.3 GPa | right | nasa-snp, section 5.1.2, room temperature table, page 251 |
| al-2024: stiffness | 10.5 (10.5–10.7) 10³ ksi → 72,394.9 MPa [72,394.9 to 73,773.9] | E = 10.5 for thin T3 and T361 sheet, 10.7 for thicker, ×10³ ksi | right | dod-5j, table 3.2.3.0(b1), page 3-71 |
| al-6061: stiffness | 9.9 10³ ksi → 68,258.1 MPa [67,913.4 to 68,602.8] | E = 9.9 ×10³ ksi, sheet; the plate table (b2) agrees | right | dod-5j, table 3.6.2.0(b1), page 3-264 |
| tungsten: stiffness | 399.6 GPa → 399,600 MPa [399,550 to 399,650] | 399.6 GPa | right | nasa-snp, section 3.2.1, room temperature table, page 137 |
| tungsten: poissons ratio | 0.249 → 0.249  [0.2485 to 0.2495] | 0.249 | right | nasa-snp, section 3.2.1, room temperature table, page 137 |
| tungsten: thermal expansion | 4.58 μm/(m·K) → 4.58 ×10⁻⁶/°C [4.575 to 4.585] | 4.58 μm/(m·K) | right | nasa-snp, section 3.2.1, room temperature table, page 137 |
| beryllium-copper-c17200: stiffness | 18.5 10³ ksi → 127,553 MPa [127,208 to 127,898] | E = 18.5 ×10³ ksi; rod and bar, TF00 (form and condition not in the library) | right | dod-5j, table 7.3.2.0(d), page 7-15 |
| zinc: stiffness | 12,000 kips/in² → 82,737.1 MPa [79,289.7 to 86,184.5] | 12,000 kips/in², no temperature | right; condition not in source (item 2) | nbs-447, table 67, pages 459–460 |
| red-alder: bending strength | 68,000 kPa → 68 MPa [46.24 to 89.76] | Alder, red, 12%: 68,000 kPa; modulus of rupture; variation 16% (table 5–6) | right | fpl-190, table 5–3a, pages 5–4 to 5–8 |
| yellow-birch: stiffness | 13,900 MPa → 13,900 MPa [7,784 to 20,016] | Birch, Yellow, 12%: 13,900 MPa; bending, footnote c says add 10% for shear; variation 22% (table 5–6) | right | fpl-190, table 5–3a, pages 5–4 to 5–8 |
| black-cherry: bending strength | 85,000 kPa → 85 MPa [57.8 to 112.2] | Cherry, black, 12%: 85,000 kPa; modulus of rupture; variation 16% (table 5–6) | right | fpl-190, table 5–3a, pages 5–4 to 5–8 |
| black-cherry: compressive strength | 49,000 kPa → 49 MPa [31.36 to 66.64] | Cherry, black, 12%: 49,000 kPa; parallel to grain; variation 18% (table 5–6) | right | fpl-190, table 5–3a, pages 5–4 to 5–8 |
| red-cedar: bending strength | 51,700 kPa → 51.7 MPa [35.156 to 68.244] | Cedar: Western redcedar, 12%: 51,700 kPa; modulus of rupture; variation 16% (table 5–6) | right | fpl-190, table 5–3a, pages 5–4 to 5–8 |
| white-pine: stiffness | 8,500 MPa → 8,500 MPa [4,760 to 12,240] | Pine: Eastern white, 12%: 8,500 MPa; bending, footnote c says add 10% for shear; variation 22% (table 5–6) | right | fpl-190, table 5–3a, pages 5–4 to 5–8 |
| longleaf-pine: bending strength | 100,000 kPa → 100 MPa [68 to 132] | Pine: Longleaf, 12%: 100,000 kPa; modulus of rupture; variation 16% (table 5–6) | right | fpl-190, table 5–3a, pages 5–4 to 5–8 |
| sitka-spruce: stiffness | 10,800 MPa → 10,800 MPa [6,048 to 15,552] | Spruce: Sitka, 12%: 10,800 MPa; bending, footnote c says add 10% for shear; variation 22% (table 5–6) | right | fpl-190, table 5–3a, pages 5–4 to 5–8 |
| sitka-spruce: bending strength | 70,000 kPa → 70 MPa [47.6 to 92.4] | Spruce: Sitka, 12%: 70,000 kPa; modulus of rupture; variation 16% (table 5–6) | right | fpl-190, table 5–3a, pages 5–4 to 5–8 |
| mdf: bending strength | 35.85 MPa → 35.85 MPa [35.845 to 35.855] | Modulus of rupture 35.85 MPa (5,200 lb in⁻²), static bending; direction not given | right | fpl-190, table 12–1, page 12–2 |
| rubber-sbr-plate: tensile strength | 3.0 MPa → 3 MPa [2.95 to 3.05] | 3.0 MPa | right | rubber-plates, table 3 |
| pla-prusament: stiffness | 2.54 (2.328–2.845) GPa → 2,540 MPa [2,328 to 2,845] | F 2.845, I 2.405, J 2.328, L 2.524, M 2.587 (dot for thousands, MPa); mean 2.538 GPa. F and I share settings; table 2 gives flat, 100%, 0° | right | vieweger, averaged from table 5, rows F, I, J, L and M |
| pla-prusament: yield strength | 63.5 (61.9–65.0) MPa → 63.5 MPa [61.9 to 65] | F 61.9, I 64.5, J 65.0, L 62.9, M 63.0 MPa; mean 63.46 | right | vieweger, averaged from table 5, rows F, I, J, L and M |
| resin-da2: stiffness | 2.8 ± 0.1 GPa → 2,800 MPa [2,700 to 2,900] | Tensile modulus 2.8 ± 0.1 GPa, "fully cured DA-2" | right | da2-resin, table 5 |

## Licences

| Source | What the source says | Verdict |
| --- | --- | --- |
| dod-5j | Cover: "DISTRIBUTION STATEMENT A. Approved for public release; distribution is unlimited." No copyright notice found | Matches the library. **It permits distribution and is not a copyright licence.** Legal check before release |
| nasa-snp | NASA's record: `PUBLIC_USE_PERMITTED`, `containsThirdPartyMaterial: false`, but `belongsToUsGov: false`. Two of its three listed authors are from a company, HX5 | Matches the library. **Legal check before release** |
| nbs-447, nbs-132, nbsir-3223, nist-1907, srm-1826b, srm-1827b | [NIST's terms](https://www.nist.gov/open/license): staff works have no US copyright. Where NIST may hold foreign copyright, it grants everyone a free, worldwide right to publish and adapt its data. All six are issued by NBS or NIST | Right, may ship. Monograph 132 was paid for by the Atomic Energy Commission but written by NBS staff |
| fpl-190 | Chapters 4, 5 and 12 name only authors with research posts, and no university. No copyright notice covers the tables. [USDA's policy](https://usda.gov/policies-and-links) treats most of its site as public domain and asks for credit. It was read through a stored copy, because the site refused a direct download | Right, may ship. The handbook itself has no licence line |
| ofd | LICENSE file and the data itself: MIT. The library's notice names the same owner | Right, may ship with the notice |
| vieweger, da2-resin, rubber-plates, filled-plastics | On each article: Creative Commons Attribution (CC BY), linked to version 4.0 | Right, may ship with credit |
| hard-resin | The Sheffield copy says CC BY. The publisher's Crossref record links CC BY 4.0 | Right, may ship with credit |
