// What the screen says about things the core reports, in plain words.
import type { MassProperties, Notice, Obtained, ReadOnlyReason, TaskState } from "@openform/contracts";
import type { Tone } from "@openform/ui";

const count = (n: number, thing: string) => `${n.toLocaleString("en")} ${thing}${n === 1 ? "" : "s"}`;

/** For several at once: their counts are of different moments, so none is given. */
export function asidesText(all: Notice[]): string {
  const lost = all.some((n) => n.notice === "set_aside" && n.not_kept);
  return `Changes made while an agent was working wait for you to look. ${
    lost ? "Some could not be kept, because there is no more room." : "Everything else was saved."
  }`;
}

export function noticeText(notice: Notice): string {
  switch (notice.notice) {
    case "save_finished":
      return "The last save was cut short. openform has now finished it.";
    case "upgraded":
      return `This project was upgraded from format ${notice.from} to ${notice.to}. A backup is at ${notice.backup}.`;
    case "copied":
      return `The same project is also at ${notice.other}. Give this copy its own id to keep their histories apart.`;
    case "moved":
      return `This project moved here from ${notice.from}.`;
    case "left_out":
      return `${notice.file} was left out: ${notice.why}. The file is still on the disk.`;
    case "kept_aside":
      // The shopping list is rewritten by agents as a matter of course, and what only the user may
      // do (such as taking a price) is put aside. That is no damage, and is not said as one.
      if (notice.file === "buying.json")
        return "Your buying list is as you left it. Some changes to it were not taken over, such as choices only you can make. A copy of them is kept in the project.";
      return `${notice.file} held changes that openform did not make. They are now at ${notice.kept_at}, and what was saved is in their place.`;
    case "copy_late":
      return `The result is saved, but ${notice.file} could not be updated yet: ${notice.why} openform tries again the next time you save something or open the project.`;
    case "copy_check_failed":
      return `openform could not tell whether this project is a copy: ${notice.why}.`;
    case "history_repaired":
      return `This project's history was damaged. openform saved ${count(notice.saved, "event")} from it${
        notice.lost > 0 ? `, and at least ${count(notice.lost, "event")} could not be read` : ""
      }. The damaged file is at ${notice.kept_at}. The project itself is not affected.`;
    case "work_interrupted":
      return "openform ended while agents were working. That work is marked as interrupted, and nothing was sent again.";
    case "set_aside": {
      const kept = notice.count
        ? `${count(notice.count, "change")} made while an agent was working ${notice.count === 1 ? "waits" : "wait"} for you to look. Everything else was saved.`
        : "";
      const lost = notice.not_kept
        ? `${count(notice.not_kept, notice.count ? "more change" : "change")} made while an agent was working could not be kept, because there is no more room. Look at those that are kept, and use them or throw them away.`
        : "";
      return [kept, lost].filter(Boolean).join(" ");
    }
    case "not_in_git":
      return `This project's history in Git was not added to: ${notice.why} ${notice.next_step} The project itself is not affected.`;
    case "history_failed":
      return `This project's history cannot be used at the moment: ${notice.why} You can still change the project, but agents cannot work until then.`;
    default:
      // A newer core than this screen.
      return "openform noted something about this project that this screen cannot describe. Update openform.";
  }
}

export function readOnlyText(why: ReadOnlyReason): string {
  switch (why.reason) {
    case "open_elsewhere":
      return "Another openform window is using this project. Close it there, then reload.";
    case "newer_version":
      return `A newer openform made this project (format ${why.found}; this one knows ${why.known}). Update openform to change it.`;
    case "unknown_field":
      return `${why.file} holds "${why.field}", which this openform does not know. Saving would lose it, so nothing is saved. Update openform, or remove the field.`;
    case "unfinished":
      return `The last save could not be finished, because ${why.file} cannot be replaced: ${why.why}. Free that file, then reload.`;
    case "not_allowed":
      return "The folder or the disk does not allow writing. Change its permissions, then reload.";
    default:
      return "This project cannot be changed, for a reason this screen does not know. Update openform.";
  }
}

export const taskStateText: Record<TaskState, string> = {
  queued: "Queued",
  running: "Running",
  blocked: "Blocked",
  awaiting_approval: "Waiting for you",
  interrupted: "Interrupted",
  submitted: "Submitted, not yet checked",
  accepted: "Accepted",
  failed: "Failed",
  cancelled: "Cancelled",
};

export const taskTone: Record<TaskState, Tone> = {
  queued: "idle",
  running: "info",
  blocked: "warn",
  awaiting_approval: "warn",
  interrupted: "warn",
  submitted: "info",
  accepted: "ok",
  failed: "clash",
  cancelled: "idle",
};

/** How a weight that was given was come by, so that a guess is never taken for a weighing. */
const weighedBy: Record<Obtained, string> = {
  measured: "Weight measured on a scale",
  datasheet: "Weight from a datasheet",
  reference: "Weight from a published figure",
  calculated: "Weight worked out",
  sliced: "Weight estimated by the slicer",
  estimate: "Weight is an estimate",
};

/** How a part's weight is known, without working it out here. */
export function massText(mass: MassProperties, materialName: (id: string) => string | undefined): string {
  if (mass.from === "supplied") {
    return mass.mass.state === "known" ? weighedBy[mass.mass.evidence.obtained] : "Weight not known yet";
  }
  return `Weight worked out from its shape and material: ${materialName(mass.material_id) ?? "a missing material"}`;
}
