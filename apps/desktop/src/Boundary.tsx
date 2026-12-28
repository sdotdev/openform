import { Button, Textarea } from "@openform/ui";
import { Component, type ReactNode, useSyncExternalStore } from "react";
import { CopyText } from "./CopyText";
import { TitleStrip } from "./features/shell/TitleStrip";
import type { Session } from "./session";

function Broken({ session }: { session: Session }) {
  const { brief } = useSyncExternalStore(session.subscribe, session.getState);
  const unsaved = brief.text !== brief.saved;
  return (
    <main className="mx-auto flex h-full max-w-2xl flex-col gap-3 overflow-auto p-6">
      <h1 className="text-xl font-semibold">openform could not draw this screen</h1>
      <p role="alert">Saved work is safe. Reload the window to carry on.</p>
      {unsaved && (
        <>
          <label htmlFor="rescued">This part of the brief is not saved:</label>
          <Textarea id="rescued" className="min-h-40 font-mono" readOnly value={brief.text} />
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => void session.save()}>Try saving</Button>
            <CopyText text={brief.text} field="rescued" />
            <Button variant="outline" onClick={() => session.discard()}>
              Discard the unsaved text
            </Button>
          </div>
        </>
      )}
      <Button className="self-start" variant="outline" disabled={unsaved} onClick={() => location.reload()}>
        Reload the window
      </Button>
    </main>
  );
}

/** Keeps a fault in one screen from blanking the window, and typed text with it. */
export class Boundary extends Component<{ session: Session; children: ReactNode }, { broken: boolean }> {
  state = { broken: false };

  static getDerivedStateFromError() {
    return { broken: true };
  }

  render() {
    if (!this.state.broken) return this.props.children;
    return (
      <div className="flex h-full flex-col">
        <TitleStrip />
        <div className="min-h-0 flex-1">
          <Broken session={this.props.session} />
        </div>
      </div>
    );
  }
}
