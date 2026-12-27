// The licence texts of everything openform ships. The build writes the file
// (packaging/notices.mjs), and the app carries it.
import { Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@openform/ui";
import { useState } from "react";

export function Licences() {
  const [text, setText] = useState<string>();
  const read = async () => {
    setText("Reading…");
    try {
      const file = await fetch("/licences.txt");
      if (!file.ok || file.headers.get("content-type")?.includes("html")) throw new Error("missing");
      setText(await file.text());
    } catch {
      setText("The licence texts are made when the app is built, and this copy has none.");
    }
  };
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => void read()}>
        Licences
      </Button>
      <Dialog open={text !== undefined} onOpenChange={(open) => !open && setText(undefined)}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Licences</DialogTitle>
            <DialogDescription>openform is built with the work of others.</DialogDescription>
          </DialogHeader>
          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, so the keyboard has to reach it */}
          <pre tabIndex={0} className="max-h-[60vh] overflow-auto whitespace-pre-wrap text-xs">
            {text}
          </pre>
        </DialogContent>
      </Dialog>
    </>
  );
}
