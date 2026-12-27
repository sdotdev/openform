import { lazy, Suspense } from "react"
import { Navigate, Route, Routes } from "react-router"

import { AppShell } from "@/components/shell/AppShell"
import { TooltipProvider } from "@/components/ui/tooltip"
import { Welcome } from "@/screens/Welcome"

const Workspace = lazy(() => import("@/screens/Workspace"))
const Agents = lazy(() => import("@/screens/Agents"))
const Clash = lazy(() => import("@/screens/Clash"))
const Accounts = lazy(() => import("@/screens/Accounts"))
const Storage = lazy(() => import("@/screens/Storage"))

export default function App() {
  return (
    <TooltipProvider>
      <AppShell>
        <Suspense fallback={<p className="p-6 text-muted-foreground">Loading…</p>}>
          <Routes>
            <Route path="/" element={<Navigate to="/welcome" replace />} />
            <Route path="/welcome" element={<Welcome />} />
            <Route path="/workspace" element={<Workspace key="workspace" />} />
            <Route path="/approval" element={<Workspace key="approval" approval />} />
            <Route path="/agents" element={<Agents />} />
            <Route path="/clash" element={<Clash />} />
            <Route path="/accounts" element={<Accounts />} />
            <Route path="/storage" element={<Storage />} />
            <Route path="*" element={<Navigate to="/welcome" replace />} />
          </Routes>
        </Suspense>
      </AppShell>
    </TooltipProvider>
  )
}
