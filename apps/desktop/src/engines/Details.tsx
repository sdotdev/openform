// All that the gate's question would show. It stands at every Download button,
// because that press is the user's yes (decision 0010).

import type { Engine } from "./manager";
import { size } from "./words";

export function Details({ engine }: { engine: Engine }) {
  const rows = [
    ["Version", engine.version],
    ["Programs", engine.programs.map((p) => `${p.name} ${p.version}`).join(", ")],
    ["Download", size(engine.downloadBytes)],
    ["On disk", size(engine.installedBytes)],
    ["Licence", engine.licence],
    ["From", engine.source],
    ["Hosts", engine.hosts.join(", ")],
  ];
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
      {rows.map(([term, value]) => (
        <div key={term} className="contents">
          <dt className="text-muted-foreground">{term}</dt>
          <dd className="break-all">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
