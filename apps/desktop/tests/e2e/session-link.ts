// Stands in for a core that starts agents, for a test that asks for one.
import type { SessionLink } from "../../src/sessions/link";

declare global {
  interface Window {
    openformAgent?: {
      /** The command that fails. */
      refuse?: string;
      /** The command that is never replied to. */
      hang?: string;
    };
  }
}

export const link: SessionLink = {
  get runs() {
    return window.openformAgent !== undefined;
  },
};
