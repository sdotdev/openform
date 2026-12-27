# openform look and feel prototype (trial 0.6)

Clickable screens with sample data. Nothing is simulated, connected or downloaded.
Needs Node 22.22 or later.

```sh
npm ci
npm run dev      # open the printed address
npm run lint
npm run check    # build, screenshots, contrast (axe) and keyboard checks
```

`npm run check` uses Playwright 1.63.0. On a machine without its browser, run
`npx playwright install chromium` first.

| Route | Screen |
| --- | --- |
| `#/welcome` | First launch |
| `#/workspace` | Conversation, twin, changes, code and workflow |
| `#/agents` | Agent list and the space for the agent map |
| `#/clash` | A clash and its proposed fix |
| `#/approval` | An approval request |
| `#/accounts` | AI accounts |
| `#/storage` | Engines and size limits |

## For the Crew visuals package

All colours are CSS variables in `src/tokens.css`, set for light on `:root` and dark on `.dark`:

- Surfaces and text: `--background --surface --card --popover --foreground --muted --muted-foreground --accent --border --input --ring`
- Status: `--status-ok --status-warn --status-clash --status-info`, each with a `-soft` background
- Agents: `--agent-lead --agent-mechanical --agent-code --agent-electronics --agent-design`, and `--agent-foreground` for text on them

The package plugs into `CrewSlot` (`src/components/CrewSlot.tsx`), used on the agents screen and in the workspace.
Agent shapes in `src/components/AgentMark.tsx` are stand-ins for the characters.
