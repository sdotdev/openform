# Sources for the materials library

**We can cover 59 materials from sources we may reuse, across all ten groups in the brief. Resin and rubber are thin, and some everyday materials have no source yet: brass, cast iron, plain nylon, polypropylene, polyethylene and silicone rubber.**

This is the list for package 2.8, for the lead to approve. It holds no values. Every link was read on 27 December 2026 unless a row says otherwise. This is a reading of the terms, not legal advice. A second reader has since [checked every density](second-reading.md).

## Sources to approve

| Id | Source | Covers | Terms |
| --- | --- | --- | --- |
| `dod-5j` | [MIL-HDBK-5J](https://everyspec.com/MIL-HDBK/MIL-HDBK-0001-0099/MIL_HDBK_5J_139/), US Department of Defense, 2003 | Density, stiffness and strength of dozens of metals | [A](#a-us-military-handbook) |
| `nasa-snp` | [SNP-HDBK-0008 rev. 3.1](https://ntrs.nasa.gov/citations/20240004217), NASA | Aluminium 7075, stainless 304, titanium and others | [B](#b-nasa) |
| `nbs-447` | [NBS Circular 447](https://nvlpubs.nist.gov/nistpubs/Legacy/circ/nbscircular447.pdf), 1943, table 67 | Density of pure metals, and stiffness of some | [C](#c-us-standards-bureau-nist-formerly-nbs) |
| `nist-1907` | NIST Technical Note [1907](https://nvlpubs.nist.gov/nistpubs/TechnicalNotes/NIST.TN.1907.pdf) | Stiffness of structural steel | C |
| `nbsir-3223` | [NBSIR 85-3223](https://nvlpubs.nist.gov/nistpubs/Legacy/IR/nbsir85-3223.pdf), 1985 | Density of steel, concrete, brick, plasterboard, plaster, glass and some plastics | C |
| `nbs-132` | [NBS Monograph 132](https://nvlpubs.nist.gov/nistpubs/Legacy/MONO/nbsmonograph132.pdf), 1973 | Density and other properties of six kinds of plastic | C |
| `srm-1826b`, `srm-1827b` | NIST certificates for [soda-lime](https://tsapps.nist.gov/srmext/certificates/archives/1826b.pdf) and [lead silica](https://tsapps.nist.gov/srmext/certificates/archives/1827b.pdf) glass | Very accurate density of one batch of each | C |
| `fpl-190` | [Wood Handbook, 2010](https://research.fs.usda.gov/treesearch/37440), FPL-GTR-190, chapters 5 and 12 | Specific gravity, stiffness and strength of woods and wood panels | [D](#d-wood-handbook) |
| `ofd` | [Open Filament Database](https://openfilamentdatabase.org), version 2026.12.26 | Density of over 2,300 filaments | [E](#e-open-filament-database) |
| `vieweger` | [Vieweger and others, 2024](https://doi.org/10.3390/polym16111576) | Stiffness and strength of one brand of printed PLA | [F](#f-creative-commons-papers) |
| `da2-resin` | [Tu and others, 2020](https://doi.org/10.3390/ma13184109) | Measured density, stiffness and strength of one laboratory resin, DA-2 | F |
| `hard-resin` | [Poyraz, 2023](https://doi.org/10.1590/1980-5373-mr-2022-0362) | Density of one ABS-like printing resin, after final curing | F |
| `rubber-plates` | [Paper on rubber embossing plates, 2022](https://doi.org/10.3390/polym14122485), table 3 | Density and hardness of three rubber plates | F |
| `filled-plastics` | [Jozwik and others, 2020](https://doi.org/10.3390/ma13010075), table 1 | Density of six plastics with additives, such as oil-filled nylon | F |

## The Wood Handbook question

**Settled: use the 2010 edition, not the 2021 one that trial 0.5 used.**

- The publisher's own statement exists. The US Department of Agriculture says: "Most information presented on the USDA Web site is considered public domain information" and "Public domain information may be freely distributed or copied" ([USDA policies](https://usda.gov/policies-and-links)). It asks for credit and warns that some items on the site belong to others.
- "Most" is not "all", so we also checked who wrote each chapter. US government staff cannot hold US copyright in their official work, but other people can.
- The 2021 chapter on wood strength names a co-author from Mississippi State University. We cannot confirm that part is free to reuse.
- In the 2010 edition, chapter 5 is by one Forest Service engineer, and chapter 12 is by two engineers listed with research posts at the Forest Products Laboratory.
- Neither edition contains a copyright notice for the tables. Some pictures are "used by permission", so we take no pictures.

`materials.json` in trial 0.5 still cites the 2021 edition. The library must take its wood values from the 2010 edition and check them again.

## Materials and where each would come from

"Density only" means that strength and stiffness stay unknown for now.

| Group | Materials | Count | Source |
| --- | --- | --- | --- |
| Steel | Structural; 1025 carbon; 4130 alloy; stainless 301; stainless 304; stainless 17-4PH | 6 | `nbsir-3223`, `nist-1907`, `dod-5j`, `nasa-snp` |
| Aluminium | 2024; 5052; 5083; 6061; 7075; cast 356 | 6 | `dod-5j` |
| Other metals | Magnesium AZ31B; pure titanium; titanium 6Al-4V; Inconel 718; manganese bronze C86500; beryllium copper C17200 | 6 | `dod-5j` |
| Pure metals | Copper; nickel; zinc; tin; lead (no strength) | 5 | `nbs-447` |
| Timber | Red alder; white ash; American beech; yellow birch; Douglas-fir; eastern white pine; redwood; balsa | 8 | `fpl-190` |
| Sheet | Plywood; oriented strandboard; MDF; particleboard; hardboard; plasterboard (density only) | 6 | `fpl-190`, `nbsir-3223` |
| Concrete | Normal weight (density only) | 1 | `nbsir-3223` |
| Brick | Common clay brick (density only) | 1 | `nbsir-3223` |
| Glass | Soda-lime; lead silica (density only) | 2 | `srm-1826b`, `srm-1827b`, `nbsir-3223` |
| Plastics | Acrylic; PVC; solid polystyrene; polycarbonate; PTFE; PET | 6 | `nbsir-3223`, `nbs-132` |
| Rubber | One natural, one SBR and one chloroprene plate | 3 | `rubber-plates` |
| Filament | PLA; PETG; ABS; ASA; TPU 95A; polycarbonate; nylon 12 (PA12) | 7 | `ofd`, and `vieweger` for one PLA |
| Resin | DA-2 laboratory resin; one ABS-like resin (density only) | 2 | `da2-resin`, `hard-resin` |

That makes 59. The metals handbook and the Wood Handbook hold many more if we want them.

Be careful with these when the library is built:

- **Rubber and resin** entries each describe one tested product. Show them as products, never as "rubber" or "resin" in general.
- **Wood and wood panels** give specific gravity, which is dry weight compared with volume at a stated moisture. It must be converted to real density, with the moisture shown. Balsa is listed only for green (wet) wood volume.
- **NBSIR 85-3223** collects its figures from other works. Record it as a second-hand source, with the reference it gives.
- **MIL-HDBK-5J** gives density in lb/in³ to two or three figures, so keep a matching range.
- **NBS 132** is written for very cold use. Take only its room temperature figures.

## No source we can reuse yet

- **Metals:** brass, grey cast iron, zinc casting alloy, tin bronze.
- **Plastics:** plain nylon, acetal, polypropylene, polyethylene (HDPE and LDPE), and ABS sheet. ABS and nylon 12 are covered only as filament. `filled-plastics` has oil-filled nylon and aluminium-filled acetal, but those are different materials.
- **Rubber:** silicone, EPDM and nitrile. No general figure for any rubber.
- **Resin:** no big-brand printing resin. Formlabs publishes densities but gives no permission to reuse them.
- **Building:** lightweight concrete, concrete blocks, aerated concrete, engineering brick, stone, fibre-cement and borosilicate glass.

A user can still type a value from the label or data sheet, or weigh a part. openform marks it as theirs.

## Checked and not proposed

| Source | Why not |
| --- | --- |
| [Australia's building code, NCC 2022](https://abcb.gov.au/editions/ncc-2022/adopted/volume-two/preface/copyright-and-licence-notice) | It has the best building materials table, but its licence is CC BY-ND: "You may not make derivatives of this publication, but may only use a verbatim copy." We read the notice in Volume Two and the table in Volume One |
| [Formlabs resin densities](https://formlabs.com/support/Density-of-selected-Formlabs-SLA-resins/) | Marked "© Formlabs 2026", with no reuse terms. Asking them is an option for S |
| [PNNL-15870 Rev. 2](https://www.pnnl.gov/main/publications/external/technical_reports/PNNL-15870Rev2.pdf), hundreds of materials | Written by Battelle under a US government contract, not by government staff. It has no reuse statement. Useful to check our figures against |
| [NIST Technical Note 1681](https://nvlpubs.nist.gov/nistpubs/technicalnotes/nist.tn.1681.pdf) | First approved, then taken out. The chapters with the figures for steel and concrete have authors from universities and a trade body, so they are not wholly government work |
| Wood Handbook 2021 (FPL-GTR-282) | One author is from a university. See above |
| [EPDM rubber paper](https://doi.org/10.1039/d4ra00733f) | CC BY-NC bans commercial use |
| [Review of common plastics](https://pmc.ncbi.nlm.nih.gov/articles/PMC9088909/) | CC BY-NC-ND |
| [nicoguaro/material_database](https://github.com/nicoguaro/material_database) | Open Data Commons Attribution, but we could not open its list of sources |
| [SpoolmanDB](https://github.com/Donkie/SpoolmanDB) | MIT, but some defaults look wrong. Backup only |
| [openmaterialsdb](https://github.com/iggypcnfsky/openmaterialsdb), [Engineering Materials Database](https://github.com/scroberts/Engineering-Materials-Database) | Open licences, but the origin of their figures is unclear or includes sites that may not allow it. Details are in the [0.5 findings](../findings/0.5.md) |
| US aviation authority (FAA) fire reports on plastics | The sites refused our download, so we could not read them. They may fill the plastics gap |

## Licence texts

### A. US military handbook

Printed on the cover: "DISTRIBUTION STATEMENT A. Approved for public release; distribution is unlimited."

That allows anyone to have the document. It is not a copyright licence. We found no copyright notice in it, and works by US government staff have no US copyright. Contractors helped with parts of the data, so **this is the weakest basis on the list, and it carries most of the metals.** We recommend it for plain facts such as density and stiffness, without copying its layout, wording or charts. The copy we read is on EverySpec, which is not a government site. The handbook is no longer current: its successor, MMPDS, is sold and is not proposed.

### B. NASA

NASA's record for this document says `PUBLIC_USE_PERMITTED` and `containsThirdPartyMaterial: false` ([record](https://ntrs.nasa.gov/api/citations/20240004217)). The same record says `belongsToUsGov: false`, and company staff are among its authors, so we rely on the public use permission and do not call it a government work. **This goes on the legal check before the first public release.** Use its room temperature tables, not its comparison curves, which cite a paid handbook.

### C. US standards bureau (NIST, formerly NBS)

From [NIST's terms](https://www.nist.gov/open/license): works by NIST staff "are not subject to copyright protection in the United States. This data/work may be subject to foreign copyright." NIST asks for credit. This does not cover NIST's "Standard Reference Data" products, which are copyrighted, so none are proposed.

### D. Wood Handbook

See the section above. Credit: "U.S. Department of Agriculture".

### E. Open Filament Database

MIT licence, "Copyright © 2025 SimplyPrint ApS and the Open Filament Database contributors". The notice must travel with the data. The full text is in [CREDITS.md](../../trials/0.5-cad/materials/CREDITS.md). Brand logos are not covered. The project also asks public products to credit it.

### F. Creative Commons papers

Each is published under the Creative Commons Attribution licence (CC BY). [Its text](https://creativecommons.org/licenses/by/4.0/legalcode.en) allows commercial use and changes if we credit the authors, link the licence and say what we changed. The credit for each paper is its authors, title, journal, year and link.

## Decisions for the lead

1. **Approve or refuse MIL-HDBK-5J for density and stiffness.** We recommend yes, for facts only. Without it, most alloys go: aluminium 7075, stainless 304 and titanium 6Al-4V stay through NASA, and structural steel through NIST.
2. **US government works outside the United States.** They may still be protected in other countries, including where openform is used. We recommend shipping the facts with full credit, and getting this checked before the first public release.
3. **Approve the other sources**, so that values can be added once packages 1.1 and 2.0 merge.
