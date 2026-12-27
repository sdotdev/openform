import { Button } from "@openform/ui";
import { useState } from "react";

/** Copies text that could not be saved. `field` holds it too, to select by hand. */
export function CopyText({ text, field }: { text: string; field: string }) {
  const [said, setSaid] = useState("");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setSaid("Copied.");
    } catch {
      (document.getElementById(field) as HTMLTextAreaElement | null)?.select();
      setSaid("The text is selected. Press Ctrl+C, or Cmd+C on a Mac.");
    }
  };
  return (
    <>
      <Button variant="outline" onClick={() => void copy()}>
        Copy the text
      </Button>
      <span role="status" className="self-center text-muted-foreground">
        {said}
      </span>
    </>
  );
}
