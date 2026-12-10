"use client";

import { forwardRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ArrowRight,
  BookOpen,
  ChevronDown,
  ListChecks,
  LoaderCircle,
  Menu,
  Network,
  Waypoints,
  type LucideIcon,
} from "lucide-react";
import { listModesByGroup } from "@/modes/registry";
import { usePendingNav } from "@/lib/navigation/pendingNav";
import { AccountMenu } from "@/components/lms/AccountMenu";
import { BrandMark } from "@/components/lms/BrandMark";
import { MODE_UI } from "@/components/lms/modeUi";
import { useStudioAccess } from "@/components/site/StudioAccess";
import { ThemeToggle } from "@/components/site/ThemeToggle";
import { useOptionalTheme } from "@/components/site/ThemeProvider";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";

type SiteHeaderProps = {
  variant?: "default" | "marketing";
};

const NAV_LINK =
  "cursor-pointer text-[15px] font-medium tracking-[-0.01em] text-[#1a2b3c] transition-colors hover:text-[#1b6ca8]";

function FeatureRow({
  href,
  title,
  hint,
  icon: Icon,
  onPick,
  badge,
}: {
  href: string;
  title: string;
  hint: string;
  icon: React.ComponentType<{ className?: string }>;
  onPick: (href: string) => void;
  badge?: "new" | "beta" | "lab";
}) {
  return (
    <Link
      href={href}
      onClick={(event) => {
        event.preventDefault();
        onPick(href);
      }}
      className="group flex items-start gap-3 rounded-lg px-3 py-2.5 no-underline outline-none transition-colors hover:bg-[#f4f7fb] focus-visible:bg-[#f4f7fb]"
    >
      <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-[#d4e8f6] text-[#0f4f7c]">
        <Icon className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2 text-[14px] font-medium tracking-[-0.01em] text-[#1a2b3c]">
          <span>{title}</span>
          {badge ? (
            <span className="rounded-full bg-[#d5efe4] px-1.5 py-0.5 text-[9px] font-bold tracking-[0.08em] text-[#2a7a5c] uppercase">
              {badge}
            </span>
          ) : null}
        </span>
        <span className="mt-0.5 block text-[13px] leading-5 text-[#6a7d90]">
          {hint}
        </span>
      </span>
    </Link>
  );
}

type MarketingNavItem = {
  label: string;
  href: string;
  hint: string;
  icon: LucideIcon;
  /** "anchor" reserved for in-page links (e.g. #pricing) when that nav returns. */
  kind: "studio" | "anchor";
};

/** Marketing nav menus — each group is a desktop dropdown / mobile section. */
const MARKETING_NAV_GROUPS: {
  id: string;
  label: string;
  items: MarketingNavItem[];
}[] = [
  {
    id: "learners",
    label: "Learners",
    items: [
      {
        label: "AI Tutor",
        href: "/smart-tutor",
        kind: "studio",
        icon: BookOpen,
        hint: "Talk through a topic with diagrams when they help.",
      },
      {
        label: "Generate Quizzes",
        href: "/generate-quizzes",
        kind: "studio",
        icon: ListChecks,
        hint: "Turn a lesson or topic into practice questions.",
      },
    ],
  },
  {
    id: "software-visuals",
    label: "Software Visuals",
    items: [
      {
        label: "System Design",
        href: "/system-design",
        kind: "studio",
        icon: Network,
        hint: "Watch a full design stay on the board.",
      },
      {
        label: "Check your code",
        href: "/vibe-know",
        kind: "studio",
        icon: Waypoints,
        hint: "Paste a repo and run checks on each feature.",
      },
    ],
  },
];

const MarketingNavRow = forwardRef<
  HTMLButtonElement,
  {
    item: MarketingNavItem;
    dark: boolean;
    active: boolean;
    pending: boolean;
    onPick: () => void;
  }
>(function MarketingNavRow({ item, dark, active, pending, onPick }, ref) {
  const Icon = item.icon;
  return (
    <button
      ref={ref}
      type="button"
      onClick={onPick}
      className={cn(
        "group flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors",
        dark
          ? active
            ? "bg-white/10"
            : "hover:bg-white/8"
          : active
            ? "bg-[#f4f1ff]"
            : "hover:bg-[#fafafa]",
      )}
    >
      <span
        className={cn(
          "flex size-9 shrink-0 items-center justify-center rounded-lg",
          dark ? "bg-white/10 text-white" : "bg-[#f0ebff] text-[#5b45c7]",
        )}
      >
        <Icon className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            "block text-[14px] font-medium tracking-[-0.01em]",
            dark
              ? active
                ? "text-white"
                : "text-white/90"
              : active
                ? "text-[#5b4fd4]"
                : "text-[#16161a]",
          )}
        >
          {item.label}
        </span>
        <span
          className={cn(
            "mt-0.5 block text-[12px] leading-4",
            dark ? "text-white/50" : "text-[#71717a]",
          )}
        >
          {item.hint}
        </span>
      </span>
      <span
        className={cn(
          "flex size-7 shrink-0 items-center justify-center rounded-full transition",
          dark
            ? "bg-white/10 text-white/70 group-hover:bg-white/15 group-hover:text-white"
            : "bg-[#f4f4f5] text-[#71717a] group-hover:bg-[#7c5cfc] group-hover:text-white",
        )}
      >
        {pending ? (
          <LoaderCircle className="size-3.5 animate-spin" aria-label="Loading" />
        ) : (
          <ArrowRight className="size-3.5" />
        )}
      </span>
    </button>
  );
});

function goMarketingNav(
  item: MarketingNavItem,
  openStudio: (href: string) => void,
) {
  if (item.kind === "studio") {
    openStudio(item.href);
    return;
  }
  const el = document.getElementById(item.href.replace(/^#/, ""));
  if (el) {
    el.scrollIntoView({ behavior: "smooth", block: "start" });
    return;
  }
  window.location.assign(`/${item.href}`);
}

function pathUnder(pathname: string, href: string) {
  if (pathname === href) return true;
  if (href === "/smart-tutor") {
    return (
      pathname === "/smart-tutor/voice-tutor" ||
      pathname === "/smart-tutor/physics-tutor"
    );
  }
  return pathname.startsWith(`${href}/`);
}

export function SiteHeader({ variant = "default" }: SiteHeaderProps) {
  const { openStudio, openAuth, openGetStarted } = useStudioAccess();
  const [featuresOpen, setFeaturesOpen] = useState(false);
  const [openGroupId, setOpenGroupId] = useState<string | null>(null);
  const studios = listModesByGroup("studio");
  const more = listModesByGroup("more");
  const labs = listModesByGroup("lab");
  const marketing = variant === "marketing";
  const pathname = usePathname();
  const pendingHref = usePendingNav()?.href ?? null;
  /** "Try it out!" closes its popover on pick, so its trigger carries the spinner. */
  const popoverNavPending = [...studios, ...more, ...labs].some(
    (mode) => mode.href === pendingHref,
  );
  const { theme } = useOptionalTheme();
  const dark = marketing && theme === "dark";

  function pick(href: string) {
    setFeaturesOpen(false);
    setOpenGroupId(null);
    openStudio(href);
  }

  const marketingLinkClass = (active: boolean) =>
    cn(
      "inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[13px] font-medium outline-none transition-colors",
      dark
        ? cn(
            "hover:bg-white/8 hover:text-white focus-visible:text-white",
            active ? "bg-white/10 text-white" : "text-white/70",
          )
        : cn(
            "hover:bg-[#fafafa] hover:text-[#16161a] focus-visible:text-[#16161a]",
            active ? "bg-[#f4f1ff] text-[#5b4fd4]" : "text-[#16161a]",
          ),
    );

  return (
    <header
      className={cn(
        "sticky top-0 z-50 border-b",
        marketing
          ? dark
            ? "border-[#2a2a2e] bg-[#16161a]"
            : "border-[#ececee] bg-white"
          : "border-border/80 bg-glass backdrop-blur-md",
      )}
    >
      <div
        className={cn(
          "relative mx-auto flex items-center",
          marketing
            ? "h-12 max-w-6xl px-4 md:px-6"
            : "min-h-16 max-w-7xl gap-6 px-5 py-2.5 lg:px-10",
        )}
      >
        <BrandMark
          compact={!marketing}
          size={marketing ? "sm" : "lg"}
          onDark={dark}
          className={cn(
            marketing && !dark && "[&>span]:text-[#16161a]",
          )}
        />

        <nav
          className={cn(
            "hidden items-center md:flex",
            marketing
              ? "absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 gap-6 lg:gap-7"
              : "absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 gap-8",
          )}
          aria-label="Primary"
        >
          {marketing
            ? (
              <>
                {MARKETING_NAV_GROUPS.map((group) => {
                  const open = openGroupId === group.id;
                  const active = group.items.some(
                    (item) =>
                      item.kind === "studio" && pathUnder(pathname, item.href),
                  );
                  const pending = group.items.some(
                    (item) => item.href === pendingHref,
                  );
                  return (
                    <Popover
                      key={group.id}
                      open={open}
                      onOpenChange={(next) =>
                        setOpenGroupId(next ? group.id : null)
                      }
                    >
                      <PopoverTrigger asChild>
                        <button
                          type="button"
                          className={cn(
                            marketingLinkClass(active || open),
                            "gap-1",
                          )}
                        >
                          {group.label}
                          {pending ? (
                            <LoaderCircle
                              className="size-3.5 animate-spin"
                              aria-label="Loading"
                            />
                          ) : (
                            <ChevronDown
                              className={cn(
                                "size-3.5 opacity-70 transition duration-200",
                                open && "rotate-180",
                              )}
                            />
                          )}
                        </button>
                      </PopoverTrigger>
                      <PopoverContent
                        align="center"
                        sideOffset={12}
                        collisionPadding={16}
                        className={cn(
                          "w-[320px] rounded-xl border p-1.5 shadow-[0_16px_40px_-16px_rgba(22,22,26,0.28)] ring-0",
                          dark
                            ? "border-[#2a2a2e] bg-[#16161a] text-[#f4f4f5]"
                            : "border-[#ececee] bg-white text-[#16161a]",
                        )}
                      >
                        <div className="flex flex-col gap-0.5">
                          {group.items.map((item) => (
                            <MarketingNavRow
                              key={item.href}
                              item={item}
                              dark={dark}
                              active={
                                item.kind === "studio" &&
                                pathUnder(pathname, item.href)
                              }
                              pending={pendingHref === item.href}
                              onPick={() => {
                                setOpenGroupId(null);
                                goMarketingNav(item, openStudio);
                              }}
                            />
                          ))}
                        </div>
                      </PopoverContent>
                    </Popover>
                  );
                })}
                <Link
                  href="/studio"
                  className={cn(
                    "inline-flex cursor-pointer items-center rounded-full px-3 py-1 text-[13px] font-medium outline-none transition",
                    pathUnder(pathname, "/studio")
                      ? dark
                        ? "bg-white text-[#111]"
                        : "bg-[#16161a] text-white"
                      : dark
                        ? "text-white/70 hover:bg-white/8 hover:text-white"
                        : "text-[#16161a] hover:bg-[#fafafa]",
                  )}
                >
                  Studio
                </Link>
              </>
            )
            : null}
          {!marketing ? (
          <Popover open={featuresOpen} onOpenChange={setFeaturesOpen}>
            <PopoverTrigger asChild>
              <button
                type="button"
                className={cn(
                  "inline-flex items-center gap-1 outline-none transition-colors",
                  NAV_LINK,
                  featuresOpen && "text-[#1b6ca8]",
                )}
              >
                Try it out!
                {popoverNavPending ? (
                  <LoaderCircle className="size-3.5 animate-spin" aria-label="Loading" />
                ) : (
                  <ChevronDown
                    className={cn(
                      "size-3.5 text-[#6a7d90] transition duration-200",
                      featuresOpen && "rotate-180",
                    )}
                  />
                )}
              </button>
            </PopoverTrigger>
            <PopoverContent
              align="center"
              sideOffset={14}
              collisionPadding={16}
              className="w-88 rounded-xl border border-[#d5e0ea] bg-white p-1.5 text-[#1a2b3c] shadow-[0_16px_40px_-16px_rgba(26,43,60,0.28)] ring-0"
            >
              <p className="px-3 pt-2 pb-1 text-[11px] font-medium tracking-[0.06em] text-[#8a9aab] uppercase">
                Start learning
              </p>
              <div className="flex flex-col">
                {studios.map((mode) => (
                  <FeatureRow
                    key={mode.id}
                    href={mode.href}
                    title={mode.navLabel}
                    hint={MODE_UI[mode.id].hint}
                    icon={MODE_UI[mode.id].icon}
                    onPick={pick}
                    badge={mode.badge}
                  />
                ))}
              </div>

              {more.length > 0 ? (
                <>
                  <Separator className="my-1.5 bg-[#e6ebf0]" />
                  <p className="px-3 pt-1.5 pb-1 text-[11px] font-medium tracking-[0.06em] text-[#8a9aab] uppercase">
                    More
                  </p>
                  <div className="flex flex-col">
                    {more.map((mode) => (
                      <FeatureRow
                        key={mode.id}
                        href={mode.href}
                        title={mode.title}
                        hint={MODE_UI[mode.id].hint}
                        icon={MODE_UI[mode.id].icon}
                        onPick={pick}
                        badge={mode.badge}
                      />
                    ))}
                  </div>
                </>
              ) : null}

              {labs.length > 0 ? (
                <>
                  <Separator className="my-1.5 bg-[#e6ebf0]" />
                  <p className="px-3 pt-1.5 pb-1 text-[11px] font-medium tracking-[0.06em] text-[#8a9aab] uppercase">
                    Labs
                  </p>
                  <div className="flex flex-col">
                    {labs.map((mode) => (
                      <FeatureRow
                        key={mode.id}
                        href={mode.href}
                        title={mode.title}
                        hint={MODE_UI[mode.id].hint}
                        icon={MODE_UI[mode.id].icon}
                        onPick={pick}
                        badge={mode.badge}
                      />
                    ))}
                  </div>
                </>
              ) : null}
            </PopoverContent>
          </Popover>
          ) : null}
        </nav>

        <div
          className={cn(
            "flex items-center",
            marketing ? "ml-auto gap-3" : "ml-auto gap-2",
          )}
        >
          <Sheet>
            <SheetTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className={cn(
                  "md:hidden",
                  marketing
                    ? dark
                      ? "text-white hover:bg-white/10"
                      : "text-[#16161a] hover:bg-[#fafafa]"
                    : "text-[#1a2b3c] hover:bg-[#f2f4f7]",
                )}
                aria-label="Open menu"
              >
                {pendingHref !== null ? (
                  <LoaderCircle className="size-5 animate-spin" aria-label="Loading" />
                ) : (
                  <Menu className="size-5" />
                )}
              </Button>
            </SheetTrigger>
            <SheetContent
              side="right"
              className={cn(
                "w-[min(100%,20rem)] p-0",
                marketing &&
                  (dark
                    ? "border-[#2a2a2e] bg-[#16161a] text-[#f4f4f5]"
                    : "border-[#ececee] bg-white text-[#16161a]"),
              )}
            >
              <SheetHeader
                className={cn(
                  "border-b px-5 py-4",
                  marketing
                    ? dark
                      ? "border-[#2a2a2e]"
                      : "border-[#ececee]"
                    : "border-[#e6ebf0]",
                )}
              >
                <SheetTitle
                  className={cn(
                    "text-[15px] font-medium",
                    marketing && (dark ? "text-white" : "text-[#16161a]"),
                  )}
                >
                  Menu
                </SheetTitle>
              </SheetHeader>
              <nav className="flex flex-col p-2" aria-label="Mobile">
                {marketing ? (
                  <>
                    {MARKETING_NAV_GROUPS.map((group) => (
                      <div key={group.id}>
                        <p
                          className={cn(
                            "px-3 pt-2 pb-1 text-[11px] font-medium tracking-[0.06em] uppercase",
                            dark ? "text-white/40" : "text-[#a1a1aa]",
                          )}
                        >
                          {group.label}
                        </p>
                        {group.items.map((item) => (
                          <SheetClose asChild key={item.href}>
                            <MarketingNavRow
                              item={item}
                              dark={dark}
                              active={
                                item.kind === "studio" &&
                                pathUnder(pathname, item.href)
                              }
                              pending={pendingHref === item.href}
                              onPick={() => goMarketingNav(item, openStudio)}
                            />
                          </SheetClose>
                        ))}
                      </div>
                    ))}
                    <div className="mt-1 px-1">
                      <SheetClose asChild>
                        <Link
                          href="/studio"
                          className={cn(
                            "flex w-full items-center rounded-xl px-3 py-2.5 text-[14px] font-medium",
                            pathUnder(pathname, "/studio")
                              ? dark
                                ? "bg-white/10 text-white"
                                : "bg-[#16161a] text-white"
                              : dark
                                ? "text-white/80 hover:bg-white/8"
                                : "text-[#16161a] hover:bg-[#fafafa]",
                          )}
                        >
                          Studio
                        </Link>
                      </SheetClose>
                    </div>
                    <div className="mt-2 flex items-center gap-2 px-1">
                      <ThemeToggle variant="marketing" />
                      <span
                        className={cn(
                          "text-[13px]",
                          dark ? "text-white/60" : "text-[#71717a]",
                        )}
                      >
                        {dark ? "Light mode" : "Dark mode"}
                      </span>
                    </div>
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      <SheetClose asChild>
                        <button
                          type="button"
                          onClick={() => openAuth("login")}
                          className={cn(
                            "cursor-pointer rounded-lg border px-4 py-3 text-center text-[13px] font-medium",
                            dark
                              ? "border-[#2a2a2e] text-white"
                              : "border-[#ececee] bg-white text-[#16161a]",
                          )}
                        >
                          Log in
                        </button>
                      </SheetClose>
                      <SheetClose asChild>
                        <button
                          type="button"
                          onClick={openGetStarted}
                          className={cn(
                            "cursor-pointer rounded-lg px-4 py-3 text-center text-[13px] font-medium",
                            dark
                              ? "bg-white text-[#111]"
                              : "bg-[#16161a] text-white",
                          )}
                        >
                          Get started
                        </button>
                      </SheetClose>
                    </div>
                  </>
                ) : (
                  <>
                    <p className="px-3 pt-2 pb-1 text-[11px] font-medium tracking-[0.06em] text-[#8a9aab] uppercase">
                      Start learning
                    </p>
                    {studios.map((mode) => {
                      const Icon = MODE_UI[mode.id].icon;
                      return (
                        <SheetClose asChild key={mode.id}>
                          <button
                            type="button"
                            onClick={() => openStudio(mode.href)}
                            className="flex cursor-pointer items-start gap-3 rounded-lg px-3 py-2.5 text-left hover:bg-[#f2f4f7]"
                          >
                            <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-[#eef4f9] text-[#1b6ca8]">
                              <Icon className="size-4" />
                            </span>
                            <span className="min-w-0">
                              <span className="flex items-center gap-2 text-[14px] font-medium text-[#1a2b3c]">
                                <span>{mode.navLabel}</span>
                                {mode.badge ? (
                                  <span className="rounded-full bg-[#e4f5ee] px-1.5 py-0.5 text-[9px] font-bold tracking-[0.08em] text-[#2a7a5c] uppercase">
                                    {mode.badge}
                                  </span>
                                ) : null}
                              </span>
                              <span className="mt-0.5 block text-[12px] font-normal text-[#6a7d90]">
                                {MODE_UI[mode.id].hint}
                              </span>
                            </span>
                          </button>
                        </SheetClose>
                      );
                    })}
                    {more.length > 0 ? (
                      <>
                        <Separator className="my-2 bg-[#e6ebf0]" />
                        <p className="px-3 pt-1 pb-1 text-[11px] font-medium tracking-[0.06em] text-[#8a9aab] uppercase">
                          More
                        </p>
                        {more.map((mode) => {
                          const Icon = MODE_UI[mode.id].icon;
                          return (
                            <SheetClose asChild key={mode.id}>
                              <button
                                type="button"
                                onClick={() => openStudio(mode.href)}
                                className="flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5 text-left hover:bg-[#f2f4f7]"
                              >
                                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-[#eef4f9] text-[#1b6ca8]">
                                  <Icon className="size-4" />
                                </span>
                                <span className="text-[14px] text-[#1a2b3c]">
                                  {mode.title}
                                </span>
                              </button>
                            </SheetClose>
                          );
                        })}
                      </>
                    ) : null}
                    {labs.length > 0 ? (
                      <>
                        <Separator className="my-2 bg-[#e6ebf0]" />
                        <p className="px-3 pt-1 pb-1 text-[11px] font-medium tracking-[0.06em] text-[#8a9aab] uppercase">
                          Labs
                        </p>
                        {labs.map((mode) => {
                          const Icon = MODE_UI[mode.id].icon;
                          return (
                            <SheetClose asChild key={mode.id}>
                              <button
                                type="button"
                                onClick={() => openStudio(mode.href)}
                                className="flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5 text-left hover:bg-[#f2f4f7]"
                              >
                                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-[#eef4f9] text-[#1b6ca8]">
                                  <Icon className="size-4" />
                                </span>
                                <span className="text-[14px] text-[#1a2b3c]">
                                  {mode.title}
                                </span>
                              </button>
                            </SheetClose>
                          );
                        })}
                      </>
                    ) : null}
                  </>
                )}
              </nav>
            </SheetContent>
          </Sheet>

          {marketing ? (
            <>
              <ThemeToggle variant="marketing" />
              <AccountMenu
                variant="marketing"
                onLogin={() => openAuth("login")}
                onSignup={() => openAuth("signup")}
              />
              <button
                type="button"
                onClick={openGetStarted}
                className={cn(
                  "hidden h-9 cursor-pointer items-center rounded-lg px-3 text-[13px] font-medium outline-none transition sm:inline-flex",
                  dark
                    ? "bg-white text-[#111] hover:bg-white/90 focus-visible:ring-2 focus-visible:ring-white/40"
                    : "bg-[#16161a] text-white hover:bg-[#2a2a2e] focus-visible:ring-2 focus-visible:ring-[#5b4fd4]/40",
                )}
              >
                Get started
              </button>
            </>
          ) : (
            <AccountMenu
              variant="default"
              onLogin={() => openAuth("login")}
              onSignup={() => openAuth("signup")}
            />
          )}
        </div>
      </div>
    </header>
  );
}
