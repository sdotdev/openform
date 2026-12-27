// Whether the core can start agent sessions. The browser tests put a stand-in here.

export interface SessionLink {
  runs: boolean;
}

export const link: SessionLink = { runs: true };
