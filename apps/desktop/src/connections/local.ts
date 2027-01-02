// A choice of AI is a program, or one model on this computer that runs through a
// program. Both are kept and picked as one short text.

import type { ConnectionSetup } from "@openform/contracts";
import { visible } from "../sessions/visible";

/** Models that openform found on this computer. The core's names for them begin so. */
export const isLocal = (model: string | undefined) => model?.startsWith("local-") === true;

export const choiceOf = (provider: string, model?: string) => (isLocal(model) ? `${provider}#${model}` : provider);

export function partsOf(choice: string): [provider: string, model: string | undefined] {
  const at = choice.indexOf("#");
  return at < 0 ? [choice, undefined] : [choice.slice(0, at), choice.slice(at + 1)];
}

/** Whether a chat is with the program that `choice` names. */
export function fits(chat: { provider: string; model?: string | undefined }, choice: string) {
  const [provider, model] = partsOf(choice);
  return chat.provider === provider && (model ? chat.model === model : !isLocal(chat.model));
}

export function localModels(setups: readonly ConnectionSetup[]) {
  return setups.flatMap((of) =>
    (of.models ?? [])
      .filter((m) => m.on && isLocal(m.id))
      .map((m) => {
        // "Ollama/qwen3:8b"
        const at = m.name.indexOf("/");
        return {
          value: choiceOf(of.provider, m.id),
          provider: of.provider,
          title: visible(m.name.slice(at + 1)),
          through: visible(m.name.slice(0, at)),
        };
      }),
  );
}
