import { useEffect, useRef, useState, type ReactNode } from "react"
import { NavLink, useLocation, useNavigate } from "react-router"
import {
  BoxIcon,
  HardDriveIcon,
  MoonIcon,
  NetworkIcon,
  SearchIcon,
  ShieldQuestionIcon,
  SunIcon,
  TriangleAlertIcon,
  UserRoundIcon,
} from "lucide-react"

import { useTheme } from "@/components/theme-provider"
import { Button } from "@/components/ui/button"
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import { cn } from "cn"

const SCREENS = [
  { to: "/workspace", label: "Workspace", icon: BoxIcon },
  { to: "/agents", label: "Agents", icon: NetworkIcon },
  { to: "/clash", label: "Clash", icon: TriangleAlertIcon },
  { to: "/approval", label: "Approval", icon: ShieldQuestionIcon },
  { to: "/accounts", label: "AI accounts", icon: UserRoundIcon },
  { to: "/storage", label: "Storage", icon: HardDriveIcon },
]

const TITLES: Record<string, string> = {
  "/welcome": "Welcome",
  ...Object.fromEntries(SCREENS.map((s) => [s.to, s.label])),
}

function ThemeToggle() {
  const { theme, setTheme } = useTheme()
  const dark =
    theme === "dark" ||
    (theme === "system" && matchMedia("(prefers-color-scheme: dark)").matches)
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={dark ? "Switch to light theme" : "Switch to dark theme"}
      onClick={() => setTheme(dark ? "light" : "dark")}
    >
      {dark ? <SunIcon aria-hidden /> : <MoonIcon aria-hidden />}
    </Button>
  )
}

export function AppShell({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const { setTheme } = useTheme()
  const main = useRef<HTMLElement>(null)
  const firstRender = useRef(true)
  const navigated = useRef(false)

  // Tell screen-reader and keyboard users that the screen changed.
  useEffect(() => {
    document.title = `${TITLES[pathname] ?? "openform"} · openform`
    if (firstRender.current) {
      firstRender.current = false
      return
    }
    // A screen may already have put focus where it belongs (the Deny button).
    if (!main.current?.contains(document.activeElement)) main.current?.focus()
  }, [pathname])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault()
        navigated.current = false
        setOpen((v) => !v)
      }
    }
    addEventListener("keydown", onKey)
    return () => removeEventListener("keydown", onKey)
  }, [])

  // After the palette closes, it would otherwise hand focus back to its button.
  const finalFocus = () =>
    navigated.current
      ? (main.current?.querySelector<HTMLElement>("[data-autofocus]") ??
        main.current)
      : true

  function run(fn: () => void, goes = false) {
    navigated.current = goes
    setOpen(false)
    fn()
  }

  return (
    <div className="flex h-full flex-col">
      <button
        type="button"
        className="sr-only z-50 rounded-md bg-primary px-3 py-1.5 text-primary-foreground focus:not-sr-only focus:absolute focus:top-2 focus:left-2"
        onClick={() => main.current?.focus()}
      >
        Skip to content
      </button>
      <header className="flex h-12 shrink-0 items-center gap-3 border-b bg-surface px-3">
        <NavLink
          to="/welcome"
          className="rounded-md px-1 text-[15px] font-semibold tracking-tight"
        >
          openform
        </NavLink>
        {pathname !== "/welcome" && (
          <nav
            aria-label="Screens"
            className="flex min-w-0 items-center gap-0.5"
          >
            {SCREENS.map(({ to, label, icon: Icon }) => (
              <NavLink
                key={to}
                to={to}
                className={({ isActive }) =>
                  cn(
                    "flex h-8 items-center gap-1.5 rounded-md px-2.5 whitespace-nowrap text-muted-foreground hover:bg-accent hover:text-foreground",
                    isActive && "bg-accent font-medium text-foreground"
                  )
                }
              >
                <Icon aria-hidden className="size-4" />
                <span className="max-[1100px]:sr-only">{label}</span>
              </NavLink>
            ))}
          </nav>
        )}
        <div className="ml-auto flex items-center gap-2">
          <p className="rounded-md border border-dashed px-2 py-0.5 text-xs whitespace-nowrap text-muted-foreground">
            Prototype · sample data
          </p>
          <Button
            variant="outline"
            onClick={() => {
              navigated.current = false
              setOpen(true)
            }}
            aria-keyshortcuts="Control+K Meta+K"
          >
            <SearchIcon aria-hidden data-icon="inline-start" />
            Commands
            <kbd className="ml-1 font-mono text-xs text-muted-foreground">
              Ctrl K
            </kbd>
          </Button>
          <ThemeToggle />
        </div>
      </header>

      <main
        ref={main}
        tabIndex={-1}
        className="min-h-0 flex-1 overflow-auto outline-none"
      >
        {children}
      </main>

      <CommandDialog
        open={open}
        finalFocus={finalFocus}
        onOpenChange={setOpen}
        title="Commands"
        description="Go to a screen or change the theme"
      >
        <Command>
          <CommandInput
            placeholder="Type a screen or command"
            aria-label="Search commands"
          />
          <CommandList>
            <CommandEmpty>Nothing matches.</CommandEmpty>
            <CommandGroup heading="Go to">
              <CommandItem
                onSelect={() => run(() => navigate("/welcome"), true)}
              >
                First launch
              </CommandItem>
              {SCREENS.map((s) => (
                <CommandItem
                  key={s.to}
                  onSelect={() => run(() => navigate(s.to), true)}
                >
                  <s.icon aria-hidden />
                  {s.label}
                </CommandItem>
              ))}
            </CommandGroup>
            <CommandGroup heading="Theme">
              <CommandItem onSelect={() => run(() => setTheme("dark"))}>
                Use dark theme
              </CommandItem>
              <CommandItem onSelect={() => run(() => setTheme("light"))}>
                Use light theme
              </CommandItem>
              <CommandItem onSelect={() => run(() => setTheme("system"))}>
                Match the system theme
              </CommandItem>
            </CommandGroup>
          </CommandList>
        </Command>
      </CommandDialog>
    </div>
  )
}
