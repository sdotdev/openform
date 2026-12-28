import { Button } from "@openform/ui";
import { useState } from "react";

/** Copies text that could not be saved. `field` holds it too, to select by hand. */
export function CopyText({ text, field, words = "Copy the text" }: { text: string; field: string; words?: string }) {
  const [said, setSaid] = useState("");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setSaid("Copied.");
    } catch {
      const found = document.getElementById(field);
      if (found instanceof HTMLTextAreaElement || found instanceof HTMLInputElement) found.select();
      else if (found) getSelection()?.selectAllChildren(found);
      setSaid("The text is selected. Press Ctrl+C, or Cmd+C on a Mac.");
    }
  };
  return (
    <>
      <Button variant="outline" onClick={() => void copy()}>
        {words}
      </Button>
      <span role="status" className="self-center text-muted-foreground">
        {said}
      </span>
    </>
  );
}
