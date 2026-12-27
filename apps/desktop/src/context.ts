import { createContext, useContext } from "react";
import type { Session, SessionState } from "./session";

export const SessionContext = createContext<{ session: Session; state: SessionState } | undefined>(undefined);

export function useProject() {
  const context = useContext(SessionContext);
  if (!context?.state.opened) throw new Error("a panel was shown with no project open");
  return { ...context, opened: context.state.opened };
}
