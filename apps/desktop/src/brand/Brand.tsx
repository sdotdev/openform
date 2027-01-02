// The look of a product that is to be sold: its mark, colours, words, box and
// label. The chat asks about it, agents put looks in the folder `brand`, and the
// one chosen is `brand.json`. Everything shown is drawn from that and the parts.

import {
  boxPictureSvg,
  boxProblem,
  boxSvg,
  brandProblem,
  constructionSvg,
  FONTS,
  insertSvg,
  insideFor,
  inUse,
  type Brand as Look,
  labelSvg,
  lockupSvg,
  markSvg,
  notInPdf,
  patternSvg,
  printed,
  SHAPES,
  sheetPdf,
  stackedSvg,
  tints,
  tuckBox,
} from "@openform/brand";
import { type BrandFile, type BrandLook, type Brand as Found, newCommandId, type TypeStyle } from "@openform/contracts";
import { Button, Input, Label } from "@openform/ui";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@openform/ui/components/dropdown-menu";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@openform/ui/components/tabs";
import { type FormEvent, lazy, type ReactNode, Suspense, useCallback, useEffect, useId, useState } from "react";
import EmptyState from "@/components/kokonutui/empty-state";
import { Remembered } from "@/components/openform/remembered";
import { BrandSkeleton } from "@/components/openform/skeletons";
import { useMeshes } from "../cad/use-meshes";
import { useProject } from "../context";
import { useKept } from "../kept";
import { Later } from "../preloadable";
import { say } from "../said";
import { send } from "../transport";
import { BeforeSelling, SafetyCheck } from "./BeforeSelling";
import { brandNotes, contrast, oneColour, reversed } from "./guide";
import { makingNotes } from "./making";
import { safety } from "./safety";
import { drawnSize } from "./size";

// Loaded when a box is first looked at, as it brings the 3D library with it.
const BoxView = lazy(() => import("./BoxView"));

function useBrand() {
  const { opened } = useProject();
  const id = opened.project.manifest.id;
  // What was read last is shown at once on coming back, and read again behind it.
  const [found, setFound] = useKept<Found | undefined>("brand:found", undefined);
  const [unread, setUnread] = useState("");
  const [unsaved, setUnsaved] = useState("");
  const read = useCallback(async () => {
    const result = await send({ command: "read_brand", args: { project_id: id } });
    if (result.result === "failed") return setUnread(result.error.message);
    if (result.answer.answer !== "brand") return;
    const next = result.answer.value;
    // Left as it is when nothing changed, so that nothing on the page moves.
    setFound((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next));
    setUnread("");
  }, [id, setFound]);
  // Agents and other programs write these files while the tab is open.
  // shortcut: read every two seconds, an event from the core when one is there to use.
  useEffect(() => {
    void read();
    const look = () => void read();
    const timer = setInterval(look, 2000);
    addEventListener("focus", look);
    return () => {
      clearInterval(timer);
      removeEventListener("focus", look);
    };
  }, [read]);
  const save = async (file: BrandFile) => {
    const based_on = found?.revision;
    const result = await send({
      command: "save_brand",
      args: { project_id: id, file, ...(based_on !== undefined && { based_on }) },
    });
    if (result.result === "done" && result.answer.answer === "brand") {
      setFound(result.answer.value);
      setUnsaved("");
      return true;
    }
    if (result.result === "failed") {
      const moved = result.error.code === "conflict";
      if (moved) await read();
      setUnsaved(moved ? "brand.json changed in the folder, so your change was not saved." : result.error.message);
    }
    return false;
  };
  return { found, problem: unread || unsaved, save };
}

/** A first look, made from the project's name. Everything in it can be changed. */
export function firstLook(name: string): BrandFile {
  const words = name.match(/[\p{L}\p{N}]+/gu) ?? [];
  const letters = words
    .slice(0, 2)
    .map((word) => [...word][0]?.toUpperCase() ?? "")
    .join("");
  return {
    format: 1,
    name: [...name].slice(0, 60).join(""),
    tagline: "",
    shape: "hexagon",
    letters,
    ink: "#14285a",
    paper: "#f4f1ea",
    gap_mm: 10,
    card_um: 500,
  };
}

/** A drawing shown as a picture, so that nothing in it can run or load. */
const Drawing = ({ svg, alt, className }: { svg: string; alt: string; className: string }) => (
  <img src={`data:image/svg+xml,${encodeURIComponent(svg)}`} alt={alt} className={className} />
);

const Card = ({ title, note, children }: { title: string; note?: string; children: ReactNode }) => (
  <section aria-label={title} className="pixel-card flex flex-col gap-3 rounded-2xl border bg-card p-4">
    <div className="flex items-baseline justify-between gap-2">
      <h3 className="font-medium">{title}</h3>
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
    </div>
    {children}
  </section>
);

export function Brand() {
  const { opened } = useProject();
  const { project } = opened;
  const readOnly = opened.access.mode === "read_only";
  const { found, problem, save } = useBrand();
  const meshes = useMeshes();
  const [tab, setTab] = useKept("brand:tab", "identity");

  const alert = problem && (
    <p role="alert" className="text-destructive">
      {problem}
    </p>
  );
  if (!found) {
    return (
      alert || (
        <Later>
          <Remembered name="brand" or={<BrandSkeleton />} />
        </Later>
      )
    );
  }
  const { file, directions = [], faults = [] } = found;
  const { size, missing } = drawnSize(project, meshes);
  const skipped = faults.length > 0 && (
    <p role="alert" className="text-sm text-status-clash">
      Not shown, ask in the chat to have it put right: {faults.join("; ")}
    </p>
  );
  // What the person wrote about themselves stays when they take another look.
  const choose = (next: BrandFile) =>
    void save(
      file
        ? {
            ...next,
            gap_mm: file.gap_mm,
            card_um: file.card_um,
            ...(file.maker && { maker: file.maker }),
            ...(file.address && { address: file.address }),
            ...(file.contact && { contact: file.contact }),
            ...(file.model && { model: file.model }),
            ...(file.rating && { rating: file.rating }),
          }
        : next,
    );
  const looks = directions.length > 0 && (
    <Directions directions={directions} chosen={file} size={size} {...(!readOnly && { choose })} />
  );
  if (!file) {
    return (
      <div className="mx-auto flex w-full max-w-[720px] flex-col gap-3">
        {alert}
        {skipped}
        {looks || (
          <EmptyState
            label="Brand"
            title="No branding yet"
            description="Talk it through in the chat. Agents then draw you three looks to choose from."
            actions={
              !readOnly && (
                <div className="flex flex-wrap justify-center gap-2">
                  <Button onClick={() => say(START)}>Start branding</Button>
                  <Button variant="ghost" onClick={() => void save(firstLook(project.manifest.name))}>
                    Make a plain one
                  </Button>
                </div>
              )
            }
          />
        )}
        {looks && !readOnly && <Ask />}
        <SafetyCheck project={project} />
      </div>
    );
  }

  const look: Look = file;
  // Only the person's own words go on the box: nothing is claimed about the product.
  const facts = [file.tagline, file.rating, file.model, file.maker, file.address, file.contact].filter(
    (fact): fact is string => Boolean(fact),
  );
  const card = file.card_um / 1000;
  const inside = size && insideFor(size, file.gap_mm);
  const unfit = inside && boxProblem(inside, card);
  const box = inside && !unfit ? tuckBox(inside, card) : undefined;
  const insert = box && size && insertSvg(box.inside, size);

  // A tab that went with its last look, or with the right to edit, gives way to the first.
  const tabs = [
    ["identity", "Identity"],
    ["packaging", "Packaging"],
    ...(looks ? [["looks", "Looks"]] : []),
    ...(readOnly ? [] : [["edit", "Edit"]]),
    ["checks", "Checks"],
  ] as const;
  const open = tabs.some(([id]) => id === tab) ? tab : "identity";
  const stops = safety(project).filter((f) => f.level === "stop");

  return (
    <div className="mx-auto flex w-full max-w-[720px] flex-col gap-3">
      {alert}
      {skipped}
      <header className="flex flex-wrap items-center gap-3">
        <span className="flex rounded-lg p-1.5" style={{ background: look.paper }}>
          <Drawing svg={markSvg(look)} alt={`Logo of ${look.name}`} className="size-9" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="truncate font-medium">{look.name}</h2>
          {file.tagline && <p className="truncate text-sm text-muted-foreground">{file.tagline}</p>}
        </div>
        {!readOnly && <Ask />}
        {!readOnly && (
          <Export
            files={{
              "logo.svg": markSvg(look),
              "logo-with-name.svg": lockupSvg(look),
              "logo-one-colour.svg": markSvg(oneColour(look)),
              "logo-reversed.svg": markSvg(reversed(look)),
              "logo-stacked.svg": stackedSvg(look),
              "pattern.svg": patternSvg(look),
              ...printed(look, file.contact),
              ...(box && { "box.svg": boxSvg(box, look, facts) }),
              "label.svg": labelSvg(look, facts),
              ...(insert && { "insert.svg": insert }),
              "brand-guide.md": brandNotes(file),
              "making.md": makingNotes(project),
            }}
            icon={(pixels) => markSvg(look, pixels)}
            {...(box && { box: boxSvg(box, look, facts), unshown: notInPdf([look.name, look.letters, ...facts]) })}
          />
        )}
      </header>
      {stops.length > 0 && open !== "checks" && (
        <button
          type="button"
          onClick={() => setTab("checks")}
          className="rounded-md border-2 border-status-clash p-2 text-left text-sm font-medium"
        >
          Fix this first: {stops.map((f) => f.title).join("; ")}
        </button>
      )}
      <Tabs value={open} onValueChange={(next) => setTab(String(next))} className="gap-3">
        <TabsList variant="line">
          {tabs.map(([id, name]) => (
            <TabsTrigger key={id} value={id}>
              {name}
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value="identity" className="flex flex-col gap-3">
          <Board file={file} />
        </TabsContent>

        <TabsContent value="packaging" className="flex flex-col gap-3">
          <Card
            title="Box"
            {...(box && { note: `${box.inside.length} × ${box.inside.width} × ${box.inside.height} mm inside` })}
          >
            {box ? (
              <>
                <Suspense fallback={<div className="h-80" />}>
                  <BoxView box={box} look={look} facts={facts} />
                </Suspense>
                <p className="text-xs text-muted-foreground">
                  Not tested by folding.
                  {missing.length > 0 && ` May be too small: ${missing.join(", ")} not drawn.`}
                </p>
                <Fold title="Cut and fold lines">
                  <Drawing
                    svg={boxSvg(box, look, facts)}
                    alt="The box laid flat, with its cut and fold lines"
                    className="max-h-80 w-full"
                  />
                </Fold>
                {insert && (
                  <Fold title="Insert">
                    <Drawing svg={insert} alt="The insert that holds the product" className="max-h-40 w-full" />
                  </Fold>
                )}
              </>
            ) : (
              <p className="text-muted-foreground">{unfit ?? "Draw the parts to get a box."}</p>
            )}
          </Card>
          <Card title="Label" note="80 × 50 mm">
            <Drawing svg={labelSvg(look, facts)} alt="The label" className="w-full max-w-xs rounded-lg border" />
          </Card>
        </TabsContent>

        {looks && <TabsContent value="looks">{looks}</TabsContent>}
        {!readOnly && (
          // Kept while another tab is up, so that nothing typed is lost.
          <TabsContent value="edit" keepMounted>
            <Change file={file} save={save} />
          </TabsContent>
        )}
        <TabsContent value="checks" className="flex flex-col gap-3">
          <SafetyCheck project={project} />
          <BeforeSelling file={file} {...(!readOnly && { ask: () => say(TRIED) })} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

/** Something more that is there when wanted. */
const Fold = ({ title, children }: { title: string; children: ReactNode }) => (
  <details>
    <summary className="cursor-pointer text-sm font-medium">{title}</summary>
    <div className="mt-2">{children}</div>
  </details>
);

const TOOL = "openform brand";

/** Said in the chat to start, which the chat then leads. */
const START =
  "Let's brand this product. Ask me what you need to know, then have agents draw three looks to choose from.";

const ASKS = {
  "Three new looks":
    "Draw three new looks for the branding, unlike the ones there are. First ask me what I did not like.",
  "Simpler logo": "Make the logo in brand.json simpler, so that it reads at 16 pixels.",
  "Other colours": "Try other colours for the branding. Ask me what feeling I want.",
  "Better words": "Improve the name line, story and voice in brand.json. Ask me what is off.",
};

/** Changes are asked for in the chat, where they can be talked over. */
const Ask = () => (
  <DropdownMenu>
    <DropdownMenuTrigger render={<Button size="sm" variant="secondary" />}>Change in chat</DropdownMenuTrigger>
    <DropdownMenuContent align="end" className="w-48">
      {Object.entries(ASKS).map(([label, words]) => (
        <DropdownMenuItem key={label} onClick={() => say(words)}>
          {label}
        </DropdownMenuItem>
      ))}
    </DropdownMenuContent>
  </DropdownMenu>
);

/** The whole look on one board: the logo and how to use it, its colours, type and words, and it in use. */
function Board({ file }: { file: BrandFile }) {
  const look: Look = file;
  const dark = { ...look, ink: look.paper, paper: look.ink };
  return (
    <>
      <div className="flex justify-center overflow-hidden rounded-2xl" style={{ background: look.ink }}>
        <Drawing svg={stackedSvg(dark)} alt={`${look.name}, its mark over its name`} className="h-72 max-w-full" />
      </div>
      <Drawing svg={patternSvg(look)} alt="The pattern made from the mark" className="w-full rounded-2xl" />
      <Card title="Logo">
        <span className="flex justify-center rounded-lg p-6" style={{ background: look.paper }}>
          <Drawing svg={lockupSvg(look)} alt={`${look.name} with its mark`} className="h-24 max-w-full" />
        </span>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Variant name="One colour" back="#ffffff">
            <Drawing svg={markSvg(oneColour(look))} alt="In one colour" className="size-16" />
          </Variant>
          <Variant name="Reversed" back={look.ink}>
            <Drawing svg={markSvg(reversed(look))} alt="Reversed, on the dark colour" className="size-16" />
          </Variant>
          <Variant name="Icon" back={look.paper}>
            <Drawing svg={markSvg(look, 48)} alt="Icon at 48 pixels" className="size-12" />
          </Variant>
          <Variant name="Smallest" back={look.paper}>
            <Drawing svg={markSvg(look, 16)} alt="Icon at 16 pixels" className="size-4" />
          </Variant>
        </div>
        <figure className="flex flex-col items-center gap-2">
          <Drawing
            svg={constructionSvg(look)}
            alt="The mark on its grid"
            className="w-full max-w-xs rounded-lg border"
          />
          <figcaption className="text-xs text-muted-foreground">
            Keep the space inside the dashed line clear.
          </figcaption>
        </figure>
      </Card>
      <Colours look={look} />
      <Type file={file} />
      <Words file={file} />
      <Card title="In use">
        <div className="grid gap-3 sm:grid-cols-2">
          {Object.entries(inUse(look, file.contact)).map(([name, picture]) => (
            <figure key={name} className="flex flex-col gap-1">
              <Drawing svg={picture} alt={name} className="w-full rounded-lg" />
              <figcaption className="text-xs text-muted-foreground">{name}</figcaption>
            </figure>
          ))}
        </div>
      </Card>
    </>
  );
}

const Variant = ({ name, back, children }: { name: string; back: string; children: ReactNode }) => (
  <figure className="flex flex-col gap-1">
    <span className="flex h-24 items-center justify-center rounded-lg border" style={{ background: back }}>
      {children}
    </span>
    <figcaption className="text-xs text-muted-foreground">{name}</figcaption>
  </figure>
);

const TYPE_NAMES: Record<TypeStyle, string> = {
  sans: "Sans (Geist)",
  serif: "Serif",
  rounded: "Rounded",
  mono: "Typewriter",
};

function Colours({ look }: { look: Look }) {
  const ratio = contrast(look.ink, look.paper);
  const colours = [
    ["Background", look.paper, "flex-6"],
    ["Main", look.ink, "flex-3"],
    ...(look.accent ? [["Accent", look.accent, "flex-1"]] : []),
  ] as [string, string, string][];
  return (
    <Card title="Colours">
      <div
        className="flex h-16 overflow-hidden rounded-lg border"
        role="img"
        aria-label="How much of each colour to use"
      >
        {colours.map(([name, colour, share]) => (
          <span key={name} className={share} style={{ background: colour }} />
        ))}
      </div>
      {colours.map(([name, colour]) => (
        <div key={name} className="flex flex-col gap-1">
          <p className="flex justify-between text-xs">
            {name}
            <span className="font-mono text-muted-foreground">{colour}</span>
          </p>
          <div className="flex h-8 overflow-hidden rounded-lg border">
            {tints(colour).map((tint, i) => (
              <span key={i} className="flex-1" title={tint} style={{ background: tint }} />
            ))}
          </div>
        </div>
      ))}
      {ratio < 4.5 && (
        <p className="text-xs text-status-clash">
          Contrast {ratio.toFixed(1)} to 1: small print will be hard to read, 4.5 or more is wanted.
        </p>
      )}
    </Card>
  );
}

/** The typeface at the sizes the brand is set in, with the product's own words. */
function Type({ file }: { file: BrandFile }) {
  const type = file.type_style ?? "sans";
  return (
    <Card title="Type" note={TYPE_NAMES[type]}>
      <div
        className="flex flex-col gap-2 rounded-lg p-4"
        style={{ fontFamily: FONTS[type], background: file.paper, color: file.ink }}
      >
        <p className="text-6xl">Aa</p>
        <p className="break-words text-4xl font-bold">{file.name}</p>
        {file.tagline && <p className="text-xl">{file.tagline}</p>}
        {file.story && <p className="text-sm">{file.story}</p>}
        <p className="break-words text-sm">ABCDEFGHIJKLMNOPQRSTUVWXYZ abcdefghijklmnopqrstuvwxyz 0123456789</p>
      </div>
    </Card>
  );
}

function Words({ file }: { file: BrandFile }) {
  const said = (
    [
      ["Line under the name", file.tagline],
      ["What it is", file.story],
      ["Who it is for", file.audience],
      ["How it speaks", file.voice],
      ["The idea", file.idea],
    ] as const
  ).filter(([, words]) => words);
  if (said.length === 0) return null;
  return (
    <Card title="Words">
      <dl className="grid gap-4 sm:grid-cols-2">
        {said.map(([what, words]) => (
          <div key={what}>
            <dt className="text-xs text-muted-foreground">{what}</dt>
            <dd className="text-lg">{words}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

/** Everything of a brand that choosing a look changes: all but the label and packaging settings. */
const lookOf = (f: BrandFile) =>
  JSON.stringify([
    [f.name, f.tagline, f.shape, f.letters, f.ink, f.paper, f.mark, f.accent, f.type_style],
    [f.idea, f.audience, f.voice, f.story],
  ]);

/** The looks in the folder, side by side, each drawn as the product would wear it. */
function Directions({
  directions,
  chosen,
  size,
  choose,
}: {
  directions: BrandLook[];
  chosen: BrandFile | undefined;
  size: ReturnType<typeof drawnSize>["size"];
  choose?: (file: BrandFile) => void;
}) {
  return (
    <section aria-label="Looks to choose from" className="flex flex-col gap-2">
      {!chosen && <h3 className="font-medium">Choose a look</h3>}
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {directions.map(({ name, file }) => {
          const look: Look = file;
          const is = chosen && lookOf(chosen) === lookOf(file);
          return (
            <li
              key={name}
              aria-label={file.name}
              title={file.idea}
              className="pixel-card flex flex-col gap-2 rounded-2xl border bg-card p-3"
            >
              <span className="flex justify-center rounded-lg p-3" style={{ background: look.paper }}>
                <Drawing svg={lockupSvg(look)} alt={`${look.name} with its mark`} className="h-14 max-w-full" />
              </span>
              <Drawing
                svg={size ? boxPictureSvg(insideFor(size, file.gap_mm), look) : labelSvg(look)}
                alt={size ? "Its box" : "Its label"}
                className="h-28 w-full"
              />
              <Drawing svg={patternSvg(look, 480, 96, 48)} alt="Its pattern" className="w-full rounded-lg" />
              <span className="flex gap-1">
                {[look.ink, look.paper, look.accent].map(
                  (colour, i) =>
                    colour && (
                      <span
                        key={i}
                        title={colour}
                        className="size-5 rounded-md border"
                        style={{ background: colour }}
                      />
                    ),
                )}
              </span>
              {is ? (
                <p className="mt-auto text-sm font-medium">Chosen</p>
              ) : (
                choose && (
                  <Button className="mt-auto" size="sm" onClick={() => choose(file)}>
                    Use this look
                  </Button>
                )
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Left in the chat for the user to finish, after they have made one. */
const TRIED = "I made one. Here is what happened (what did not fit, broke, got hot or did not work): ";

const ICONS = [16, 32, 180, 512, 1024];

/** A square drawing as the base64 of a PNG of that many pixels. */
async function png(svg: string, pixels: number): Promise<string> {
  const picture = new Image();
  picture.src = `data:image/svg+xml,${encodeURIComponent(svg)}`;
  await picture.decode();
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = pixels;
  canvas.getContext("2d")?.drawImage(picture, 0, 0, pixels, pixels);
  return canvas.toDataURL("image/png").split(",")[1] as string;
}

/** Writes what is drawn here into the project's folder, for other programs. */
function Export({
  files,
  icon,
  box,
  unshown,
}: {
  files: Record<string, string>;
  icon: (pixels: number) => string;
  box?: string;
  unshown?: string;
}) {
  const { session, opened } = useProject();
  const [news, setNews] = useState("");
  const write = async () => {
    const old = opened.project.artifacts.find((a) => a.latest.tool?.name === TOOL);
    let icons: [string, string][];
    try {
      icons = await Promise.all(
        ICONS.map(async (size): Promise<[string, string]> => [`icon-${size}.png`, await png(icon(size), size)]),
      );
    } catch {
      return setNews("The icons could not be drawn, so nothing was saved. Try again.");
    }
    // The PDF is all one byte to a character, which is what btoa takes.
    if (box && !unshown) icons.push(["box.pdf", btoa(sheetPdf(box))]);
    const failed = await session.saveResult({
      id: old?.id ?? newCommandId(),
      name: "Branding files",
      kind: "other",
      tool: { name: TOOL, version: "1" },
      sources: [],
      files: [
        ...Object.entries(files).map(([name, content]) => ({
          path: `exports/brand/${name}`,
          content: { as: "text" as const, content },
        })),
        ...icons.map(([name, content]) => ({
          path: `exports/brand/${name}`,
          content: { as: "base64" as const, content },
        })),
      ],
    });
    if (failed) return setNews(`${failed.message} ${failed.next_step}`);
    const pdf = !box
      ? ""
      : unshown
        ? ` No box.pdf: it cannot show ${unshown}. Use box.svg.`
        : " Print box.pdf at 100%; its text is in Helvetica.";
    setNews(`Saved in exports/brand. The SVG text uses a font from the computer it is opened on.${pdf}`);
  };
  return (
    <>
      <Button size="sm" onClick={() => void write()}>
        Export files
      </Button>
      <p role="status" className="basis-full text-xs text-muted-foreground empty:hidden">
        {news}
      </p>
    </>
  );
}

function Change({ file, save }: { file: BrandFile; save: (file: BrandFile) => Promise<boolean> }) {
  const [typed, setTyped] = useState(file);
  const [gap, setGap] = useState(String(file.gap_mm));
  const [wrong, setWrong] = useState("");
  // What the draft started from. The file in the folder may move on under it.
  const [from, setFrom] = useState(file);
  const start = (next: BrandFile) => {
    setFrom(next);
    setTyped(next);
    setGap(String(next.gap_mm));
  };
  const same = (one: BrandFile, two: BrandFile) =>
    [...new Set([...Object.keys(one), ...Object.keys(two)])].every(
      (key) => JSON.stringify(one[key as keyof BrandFile] ?? "") === JSON.stringify(two[key as keyof BrandFile] ?? ""),
    );
  const changed = !same(typed, from) || gap !== String(from.gap_mm);
  // Nothing typed, or the file now holds what was typed: there is nothing to keep.
  const moved = !same(file, from);
  if (moved && (!changed || same({ ...typed, gap_mm: Number(gap) }, file))) start(file);
  const set = (change: Partial<BrandFile>) => setTyped((now) => ({ ...now, ...change }));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const gap_mm = Number(gap);
    const problem =
      brandProblem(typed) ??
      (Number.isInteger(gap_mm) && gap_mm >= 0 && gap_mm <= 100
        ? undefined
        : "The space round the product is a whole number from 0 to 100 mm.");
    setWrong(problem ?? "");
    if (!problem) void save({ ...typed, gap_mm });
  };
  return (
    <form aria-label="Branding" onSubmit={submit} className="flex flex-col gap-3 rounded-2xl border bg-card p-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name" value={typed.name} onChange={(name) => set({ name })} />
        <Field label="Line under the name" value={typed.tagline} onChange={(tagline) => set({ tagline })} />
        <Field label="Letters in the logo" value={typed.letters} onChange={(letters) => set({ letters })} />
        <Field label="Logo colour" type="color" value={typed.ink} onChange={(ink) => set({ ink })} />
        <Field label="Box colour" type="color" value={typed.paper} onChange={(paper) => set({ paper })} />
        <Field
          label="Accent colour"
          type="color"
          value={typed.accent || typed.ink}
          onChange={(accent) => set({ accent })}
        />
        <fieldset className="flex gap-2 sm:col-span-2">
          <legend className="mb-1 text-sm font-medium">Logo shape</legend>
          {Boolean(typed.mark?.length) && (
            <Button type="button" size="sm" variant="outline" onClick={() => set({ mark: [] })}>
              Replace the drawn mark with a shape
            </Button>
          )}
          {!typed.mark?.length &&
            SHAPES.map((shape) => (
              <Button
                key={shape}
                type="button"
                size="sm"
                variant={typed.shape === shape ? "default" : "outline"}
                aria-pressed={typed.shape === shape}
                onClick={() => set({ shape })}
              >
                {shape[0]?.toUpperCase() + shape.slice(1)}
              </Button>
            ))}
        </fieldset>
      </div>
      <Fold title="Words">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="What it is" value={typed.story ?? ""} onChange={(story) => set({ story })} />
          <Field label="Who it is for" value={typed.audience ?? ""} onChange={(audience) => set({ audience })} />
          <Field label="How it speaks" value={typed.voice ?? ""} onChange={(voice) => set({ voice })} />
        </div>
      </Fold>
      <Fold title="On the label and box">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Maker (name)" value={typed.maker ?? ""} onChange={(maker) => set({ maker })} />
          <Field label="Maker's postal address" value={typed.address ?? ""} onChange={(address) => set({ address })} />
          <Field
            label="Maker's email or website"
            value={typed.contact ?? ""}
            onChange={(contact) => set({ contact })}
          />
          <Field label="Model or batch number" value={typed.model ?? ""} onChange={(model) => set({ model })} />
          <Field
            label="Electrical rating, such as 5 V DC 1 A"
            value={typed.rating ?? ""}
            onChange={(rating) => set({ rating })}
          />
          <Field label="Space round the product (mm)" value={gap} onChange={setGap} />
        </div>
      </Fold>
      {moved && changed && (
        <div role="alert" className="flex flex-wrap items-center gap-2">
          <p>The file changed in the folder. Saving replaces it with what you typed.</p>
          <Button type="button" size="sm" variant="outline" onClick={() => start(file)}>
            Use the file's
          </Button>
        </div>
      )}
      {wrong && (
        <p role="alert" className="text-destructive">
          {wrong}
        </p>
      )}
      <Button type="submit" className="self-start">
        Save
      </Button>
    </form>
  );
}

function Field({
  label,
  value,
  onChange,
  type = "text",
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: "text" | "color";
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} type={type} value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}
