// The look of a product that is to be sold: its mark, its box and its label. The
// choices are `brand.json`. Everything shown is drawn from them and the parts.

import {
  boxPictureSvg,
  boxProblem,
  boxSvg,
  brandProblem,
  insertSvg,
  insideFor,
  type Brand as Look,
  labelSvg,
  markSvg,
  notInPdf,
  SHAPES,
  sheetPdf,
  tuckBox,
} from "@openform/brand";
import { type BrandFile, type Brand as Found, newCommandId } from "@openform/contracts";
import { Button, Input, Label } from "@openform/ui";
import { type FormEvent, type ReactNode, useCallback, useEffect, useId, useState } from "react";
import EmptyState from "@/components/kokonutui/empty-state";
import { useMeshes } from "../cad/use-meshes";
import { useProject } from "../context";
import { useKept } from "../kept";
import { Later } from "../preloadable";
import { say } from "../said";
import { send } from "../transport";
import { BeforeSelling, SafetyCheck } from "./BeforeSelling";
import { makingNotes } from "./making";
import { drawnSize } from "./size";

function useBrand() {
  const { opened } = useProject();
  const id = opened.project.manifest.id;
  // What was read last is shown at once on coming back, and read again behind it.
  const [found, setFound] = useKept<Found | undefined>("brand:found", undefined);
  const [problem, setProblem] = useState("");
  const read = useCallback(async () => {
    const result = await send({ command: "read_brand", args: { project_id: id } });
    if (result.result === "failed") return setProblem(result.error.message);
    if (result.answer.answer !== "brand") return;
    setFound(result.answer.value);
    setProblem("");
  }, [id, setFound]);
  // The file may have been changed by another program.
  useEffect(() => {
    void read();
    const look = () => void read();
    addEventListener("focus", look);
    return () => removeEventListener("focus", look);
  }, [read]);
  const save = async (file: BrandFile) => {
    const based_on = found?.revision;
    const result = await send({
      command: "save_brand",
      args: { project_id: id, file, ...(based_on !== undefined && { based_on }) },
    });
    if (result.result === "done" && result.answer.answer === "brand") {
      setFound(result.answer.value);
      setProblem("");
      return true;
    }
    if (result.result === "failed") {
      const moved = result.error.code === "conflict";
      if (moved) await read();
      setProblem(moved ? "brand.json changed in the folder, so your change was not saved." : result.error.message);
    }
    return false;
  };
  return { found, problem, save };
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
  <section aria-label={title} className="flex flex-col gap-3 rounded-2xl border bg-card p-4">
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

  const alert = problem && (
    <p role="alert" className="text-destructive">
      {problem}
    </p>
  );
  if (!found) {
    return (
      alert || (
        <Later>
          <p className="text-muted-foreground">Loading the branding…</p>
        </Later>
      )
    );
  }
  const { file } = found;
  if (!file) {
    return (
      <div className="mx-auto flex max-w-[560px] flex-col gap-3">
        {alert}
        <EmptyState
          label="Brand"
          title="No branding yet"
          description="For a product you want to sell: a logo, a box and a label."
          actions={
            !readOnly && <Button onClick={() => void save(firstLook(project.manifest.name))}>Add branding</Button>
          }
        />
        <SafetyCheck project={project} />
      </div>
    );
  }

  const look: Look = file;
  // Only the person's own words go on the box: nothing is claimed about the product.
  const facts = [file.tagline, file.rating, file.model, file.maker, file.address, file.contact].filter(
    (fact): fact is string => Boolean(fact),
  );
  const { size, missing } = drawnSize(project, meshes);
  const card = file.card_um / 1000;
  const inside = size && insideFor(size, file.gap_mm);
  const unfit = inside && boxProblem(inside, card);
  const box = inside && !unfit ? tuckBox(inside, card) : undefined;
  const insert = box && size && insertSvg(box.inside, size);

  return (
    <div className="mx-auto flex w-full max-w-[720px] flex-col gap-3">
      {alert}
      <Card title="Logo">
        <div className="flex items-end gap-4">
          <Drawing svg={markSvg(look)} alt={`Logo of ${look.name}`} className="size-28" />
          <Drawing svg={markSvg(look, 48)} alt="Icon at 48 pixels" className="size-12" />
          <Drawing svg={markSvg(look, 16)} alt="Icon at 16 pixels" className="size-4" />
          <div className="ml-auto flex gap-2">
            {[look.ink, look.paper].map((colour) => (
              <span key={colour} className="flex flex-col items-center gap-1 font-mono text-xs">
                <span className="size-10 rounded-lg border" style={{ background: colour }} />
                {colour}
              </span>
            ))}
          </div>
        </div>
      </Card>

      <Card
        title="Box"
        {...(box && { note: `${box.inside.length} × ${box.inside.width} × ${box.inside.height} mm inside` })}
      >
        {box ? (
          <>
            <div className="grid items-center gap-4 sm:grid-cols-[2fr_3fr]">
              <Drawing svg={boxPictureSvg(box.inside, look)} alt="The closed box" className="max-h-48 w-full" />
              <Drawing
                svg={boxSvg(box, look, facts)}
                alt="The box laid flat, with its cut and fold lines"
                className="max-h-56 w-full"
              />
            </div>
            {insert && <Drawing svg={insert} alt="The insert that holds the product" className="max-h-40 w-full" />}
            <p className="text-xs text-muted-foreground">
              Not tested by folding.
              {missing.length > 0 && ` May be too small: ${missing.join(", ")} not drawn.`}
            </p>
          </>
        ) : (
          <p className="text-muted-foreground">{unfit ?? "Draw the parts to get a box."}</p>
        )}
      </Card>

      <Card title="Label" note="80 × 50 mm">
        <Drawing svg={labelSvg(look, facts)} alt="The label" className="w-full max-w-xs rounded-lg border" />
      </Card>

      <SafetyCheck project={project} />

      <BeforeSelling file={file} {...(!readOnly && { ask: () => say(TRIED) })} />

      {!readOnly && (
        <Export
          files={{
            "logo.svg": markSvg(look),
            ...(box && { "box.svg": boxSvg(box, look, facts) }),
            "label.svg": labelSvg(look, facts),
            ...(insert && { "insert.svg": insert }),
            "making.md": makingNotes(project),
          }}
          icon={(pixels) => markSvg(look, pixels)}
          {...(box && { box: boxSvg(box, look, facts), unshown: notInPdf([look.name, look.letters, ...facts]) })}
        />
      )}
      {!readOnly && <Change file={file} save={save} />}
    </div>
  );
}

const TOOL = "openform brand";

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
    setNews(`Saved in exports/brand. The SVG text uses the Geist font.${pdf}`);
  };
  return (
    <div className="flex items-center gap-3">
      <Button onClick={() => void write()}>Export files</Button>
      <p role="status" className="text-xs text-muted-foreground">
        {news}
      </p>
    </div>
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
    (Object.keys(one) as (keyof BrandFile)[]).every((key) => one[key] === two[key]);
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
    <details className="rounded-2xl border bg-card p-4">
      <summary className="cursor-pointer font-medium">Change</summary>
      <form aria-label="Branding" onSubmit={submit} className="mt-3 grid gap-3 sm:grid-cols-2">
        <Field label="Name" value={typed.name} onChange={(name) => set({ name })} />
        <Field label="Line under the name" value={typed.tagline} onChange={(tagline) => set({ tagline })} />
        <Field label="Maker (name)" value={typed.maker ?? ""} onChange={(maker) => set({ maker })} />
        <Field label="Maker's postal address" value={typed.address ?? ""} onChange={(address) => set({ address })} />
        <Field label="Maker's email or website" value={typed.contact ?? ""} onChange={(contact) => set({ contact })} />
        <Field label="Model or batch number" value={typed.model ?? ""} onChange={(model) => set({ model })} />
        <Field
          label="Electrical rating, such as 5 V DC 1 A"
          value={typed.rating ?? ""}
          onChange={(rating) => set({ rating })}
        />
        <Field label="Letters in the logo" value={typed.letters} onChange={(letters) => set({ letters })} />
        <Field label="Space round the product (mm)" value={gap} onChange={setGap} />
        <Field label="Logo colour" type="color" value={typed.ink} onChange={(ink) => set({ ink })} />
        <Field label="Box colour" type="color" value={typed.paper} onChange={(paper) => set({ paper })} />
        <fieldset className="flex gap-2 sm:col-span-2">
          <legend className="mb-1 text-sm font-medium">Logo shape</legend>
          {SHAPES.map((shape) => (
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
        {moved && changed && (
          <div role="alert" className="flex flex-wrap items-center gap-2 sm:col-span-2">
            <p>The file changed in the folder. Saving replaces it with what you typed.</p>
            <Button type="button" size="sm" variant="outline" onClick={() => start(file)}>
              Use the file's
            </Button>
          </div>
        )}
        {wrong && (
          <p role="alert" className="text-destructive sm:col-span-2">
            {wrong}
          </p>
        )}
        <Button type="submit" className="justify-self-start">
          Save
        </Button>
      </form>
    </details>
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
