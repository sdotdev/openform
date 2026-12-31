// The phone in a run: it joins the board's own Wi-Fi network, and opens and uses the pages that the board serves.
import { type PhoneNow, within } from "@openform/twin";
import { Button, Input, Label } from "@openform/ui";
import { useEffect, useRef, useState } from "react";
import { Device } from "../components/openform/Device";
import { visible } from "../sessions/visible";
import frame from "./phone-frame.html?url&no-inline";
import type { TwinStore } from "./store";

export function Phone({ twin, phone }: { twin: TwinStore; phone: PhoneNow }) {
  const { state, page } = phone;
  const [password, setPassword] = useState("");
  const locked = state === "password" || state === "wrong_password";
  return (
    <section aria-labelledby="phone" className="grid gap-2">
      <h2 id="phone" className="font-medium">
        Phone, in the simulation
      </h2>
      <p className="text-muted-foreground">
        {state === "joined" ? "Joined" : locked ? "Sees" : "Joining"} the board's Wi-Fi "{visible(phone.network)}".
      </p>
      {state === "wrong_password" && <p className="text-status-warn">That password did not open it.</p>}
      {locked && (
        <form
          className="flex items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            twin.phone({ input: "join_wifi", password });
          }}
        >
          <div className="grid min-w-0 flex-1 gap-1">
            <Label htmlFor="wifi-password">Wi-Fi password</Label>
            <Input id="wifi-password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </div>
          <Button type="submit" size="sm" disabled={!password}>
            Join
          </Button>
        </form>
      )}
      {page && <Browser twin={twin} page={page} />}
    </section>
  );
}

function Browser({ twin, page }: { twin: TwinStore; page: NonNullable<PhoneNow["page"]> }) {
  const { path, status, type, text } = page;
  const view = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(0);
  const [elsewhere, setElsewhere] = useState(false);
  const failed = status === 0 || (status !== undefined && status >= 400);
  const html = text === undefined ? undefined : type?.includes("html") ? text : `<pre>${escaped(text)}</pre>`;

  useEffect(() => {
    const hear = ({ data, source }: MessageEvent) => {
      if (!source || source !== view.current?.contentWindow) return;
      if (data?.ready) return setReady((n) => n + 1);
      if (typeof data?.go !== "string") return;
      const to = within(data.go, path);
      setElsewhere(to === undefined);
      if (to === undefined) return;
      const method = data.method === "POST" ? "POST" : "GET";
      const body = String(data.body ?? "");
      // A form that is sent with GET carries its fields in the address.
      const full = method === "GET" && body ? `${to.split("?")[0]}?${body}` : to;
      twin.phone({ input: "web_request", method, path: full, body: method === "POST" ? body : "" });
    };
    addEventListener("message", hear);
    return () => removeEventListener("message", hear);
  }, [twin, path]);

  useEffect(() => {
    // The frame has no origin, so there is none to name.
    if (ready && html !== undefined) view.current?.contentWindow?.postMessage({ html }, "*");
  }, [ready, html]);

  return (
    <div className="grid gap-1">
      <div className="flex items-center justify-between gap-2">
        <p className="min-w-0 truncate font-mono text-xs text-muted-foreground">192.168.4.1{path}</p>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => twin.phone({ input: "web_request", method: "GET", path, body: "" })}
        >
          Reload
        </Button>
      </div>
      {status === undefined && <p role="status">Waiting for the board. It answers while the run goes on.</p>}
      {status === 0 && <p className="text-status-warn">The board hung up without an answer.</p>}
      {failed && status !== 0 && <p className="text-status-warn">The board answered with error {status}.</p>}
      {elsewhere && <p className="text-status-warn">That link leaves the board, and the phone has no internet.</p>}
      {/* A web page is dark on white unless it says otherwise, on a phone too. */}
      <Device kind="phone">
        <iframe
          ref={view}
          src={frame}
          title="The page on the phone"
          sandbox="allow-scripts allow-forms"
          className="size-full bg-white [color-scheme:light]"
        />
      </Device>
    </div>
  );
}

const escaped = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
