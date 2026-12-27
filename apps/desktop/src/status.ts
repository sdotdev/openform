import type { Reply } from "@openform/contracts";

/** What to tell the user about the reply to `about`. */
export function statusOf(reply: Reply): { text: string; failed: boolean } {
  if (reply.result === "failed") {
    return { text: `${reply.error.message} ${reply.error.next_step}`, failed: true };
  }
  if (reply.answer.answer === "about") {
    return { text: `Version ${reply.answer.value.version} is ready.`, failed: false };
  }
  return { text: "openform gave an answer that this screen does not understand. Restart it.", failed: true };
}
