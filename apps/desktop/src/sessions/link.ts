// Whether the core can start agent sessions. It cannot yet, so the panel is not
// offered. The browser tests put a stand-in here.

export interface SessionLink {
  runs: boolean;
}

export const link: SessionLink = { runs: false };
