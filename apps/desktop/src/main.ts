import { statusOf } from "./status";
import { send } from "./transport";

const status = document.querySelector<HTMLElement>("#status");
const retry = document.querySelector<HTMLButtonElement>("#retry");

async function start() {
  if (!status || !retry) throw new Error("index.html has lost its status line");
  status.textContent = "Starting…";
  const { text, failed } = statusOf(await send({ command: "about" }));
  status.textContent = text;
  retry.hidden = !failed;
}

retry?.addEventListener("click", start);
void start();
