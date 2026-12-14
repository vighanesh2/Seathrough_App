"use client";

import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Database, Pause, Play, Radio, Send, Timer, Workflow } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/* ---------- API shape (/api/admin/stats) ---------- */

type Section<T> = { ok: true; data: T } | { ok: false; error: string };

type CacheData = {
  status: { enabled: boolean; redisConfigured: boolean; redisReachable: boolean; pingMs: number | null };
  metrics: {
    scope?: "today_utc" | "this_instance";
    requests: Record<string, number>;
    eligible: Record<string, { requests: number; hits: number; hitRate: number }>;
    avgDurationMs: Record<string, number>;
    errors: Record<string, number>;
  };
};

type JobsData = {
  active: Record<string, number>;
  oldest_queued_seconds: Record<string, number>;
  last_hour: Record<string, number>;
  timing_last_hour: Record<string, { n: number; wait_p50: number; exec_p50: number; exec_p95: number }>;
  errors_last_hour: Record<string, number>;
  outbox_pending: number;
  runtimes: Array<{ name: string; role: string; age_seconds: number }>;
};

type Stats = {
  at: string;
  flags: { repositoryJobs: boolean; lessonJobs: boolean };
  cache: Section<CacheData>;
  jobs: Section<JobsData>;
  broker: Section<Record<string, number>>;
};

type Health = "ok" | "warn" | "down" | "off";

const COLORS: Record<Health, string> = {
  ok: "var(--success)",
  warn: "var(--warn)",
  down: "var(--error)",
  off: "var(--hairline)",
};

const POLL_MS = 5_000;
const HISTORY = 60;

/* ---------- small visual primitives ---------- */

function Dot({ health, pulse }: { health: Health; pulse?: boolean }) {
  return (
    <span className="relative inline-flex size-2.5 shrink-0">
      {pulse && health === "ok" ? (
        <span className="absolute inset-0 animate-ping rounded-full opacity-60" style={{ background: COLORS.ok }} />
      ) : null}
      <span className="relative size-2.5 rounded-full" style={{ background: COLORS[health] }} />
    </span>
  );
}

function Ring({ value, size = 88 }: { value: number | null; size?: number }) {
  const r = size / 2 - 7;
  const c = 2 * Math.PI * r;
  const pct = value === null ? 0 : Math.max(0, Math.min(1, value));
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={value === null ? "no data" : `${Math.round(pct * 100)}%`}>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--hairline)" strokeWidth={7} />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke="var(--success)"
        strokeWidth={7}
        strokeLinecap="round"
        strokeDasharray={`${pct * c} ${c}`}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
        style={{ transition: "stroke-dasharray 400ms ease" }}
      />
      <text x="50%" y="50%" dominantBaseline="central" textAnchor="middle" className="fill-ink font-mono text-[18px] font-semibold">
        {value === null ? "–" : `${Math.round(pct * 100)}%`}
      </text>
    </svg>
  );
}

function Spark({ points, color = "var(--accent)" }: { points: number[]; color?: string }) {
  const w = 120;
  const h = 28;
  if (points.length < 2) return <svg width={w} height={h} aria-hidden />;
  const max = Math.max(1, ...points);
  const step = w / (HISTORY - 1);
  const off = (HISTORY - points.length) * step;
  const d = points.map((p, i) => `${i ? "L" : "M"}${(off + i * step).toFixed(1)},${(h - 2 - (p / max) * (h - 4)).toFixed(1)}`).join(" ");
  return (
    <svg width={w} height={h} aria-hidden>
      <path d={d} fill="none" stroke={color} strokeWidth={1.75} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

/** queued / running / retrying as one segmented bar. */
function StateBar({ queued, running, retrying }: { queued: number; running: number; retrying: number }) {
  const total = queued + running + retrying;
  const seg = (n: number, color: string, label: string) =>
    n > 0 ? <div title={`${label}: ${n}`} style={{ flexGrow: n, background: color }} className="h-full transition-all" /> : null;
  return (
    <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-[var(--hairline)]" role="img" aria-label={`${queued} queued, ${running} running, ${retrying} retrying`}>
      {total === 0 ? null : (
        <>
          {seg(running, "var(--accent)", "running")}
          {seg(queued, "var(--muted)", "queued")}
          {seg(retrying, "var(--warn)", "retrying")}
        </>
      )}
    </div>
  );
}

function Num({ value, unit, tone }: { value: ReactNode; unit?: string; tone?: Health }) {
  return (
    <span className="font-mono text-[22px] font-semibold leading-none tabular-nums" style={tone && tone !== "ok" ? { color: COLORS[tone] } : undefined}>
      {value}
      {unit ? <span className="ml-0.5 text-[12px] font-medium text-muted">{unit}</span> : null}
    </span>
  );
}

function Label({ children }: { children: ReactNode }) {
  return <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">{children}</span>;
}

function Panel({ icon, title, health, children, note }: { icon: ReactNode; title: string; health: Health; children: ReactNode; note?: string }) {
  return (
    <section className="rounded-2xl border border-border bg-card p-5 shadow-sm">
      <header className="mb-4 flex items-center gap-2">
        <span className="text-muted">{icon}</span>
        <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
        <Dot health={health} />
        {note ? <span className="ml-auto rounded-full bg-[var(--hairline)] px-2 py-0.5 text-[11px] text-muted">{note}</span> : null}
      </header>
      {children}
    </section>
  );
}

const secs = (s: number | undefined | null) =>
  s == null ? "–" : s < 1 ? `${Math.round(s * 1000)}ms` : s < 90 ? `${s.toFixed(s < 10 ? 1 : 0)}s` : `${Math.round(s / 60)}m`;

const ERR = (e: string) =>
  ({ not_set_up: "not set up", not_configured: "off", timeout: "timeout", unavailable: "down" })[e] ?? e;

/* ---------- page ---------- */

export function StatsDashboard() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [authed, setAuthed] = useState<boolean | null>(null);
  const [paused, setPaused] = useState(false);
  const [stale, setStale] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [hist, setHist] = useState<{ hit: number[]; active: number[] }>({ hit: [], active: [] });

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/stats", { cache: "no-store" });
      if (res.status === 401) {
        setAuthed(false);
        return;
      }
      const next = (await res.json()) as Stats;
      setAuthed(true);
      setStale(false);
      const push = (arr: number[], v: number | null) => (v === null ? arr : [...arr, v].slice(-HISTORY));
      let hit: number | null = null;
      if (next.cache.ok) {
        const e = Object.values(next.cache.data.metrics.eligible);
        const req = e.reduce((a, x) => a + x.requests, 0);
        hit = req ? e.reduce((a, x) => a + x.hits, 0) / req : 0;
      }
      const active = next.jobs.ok ? Object.values(next.jobs.data.active).reduce((a, b) => a + b, 0) : null;
      setHist((h) => ({ hit: push(h.hit, hit), active: push(h.active, active) }));
      setStats(next);
    } catch {
      setStale(true);
    }
  }, []);

  useEffect(() => {
    if (paused || authed === false) return;
    const first = setTimeout(load, 0);
    const t = setInterval(load, POLL_MS);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [load, paused, authed]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(t);
  }, []);

  if (authed === false) return <Login onDone={() => setAuthed(null)} />;

  const age = stats ? Math.max(0, Math.round((now - Date.parse(stats.at)) / 1000)) : null;

  return (
    <div className="min-h-dvh bg-board text-ink">
      <div className="mx-auto max-w-6xl px-5 py-8">
        <header className="mb-6 flex items-center gap-3">
          <h1 className="font-display text-2xl font-semibold">Stats</h1>
          <Dot health={stale ? "down" : paused ? "off" : "ok"} pulse={!paused && !stale} />
          <span className="font-mono text-[12px] text-muted tabular-nums">{age === null ? "…" : `${age}s`}</span>
          <Button variant="ghost" size="sm" className="ml-auto" onClick={() => setPaused((p) => !p)} aria-label={paused ? "Resume" : "Pause"}>
            {paused ? <Play className="size-4" /> : <Pause className="size-4" />}
          </Button>
        </header>

        {stats ? <Processes stats={stats} /> : <div className="h-14 animate-pulse rounded-2xl bg-card" />}

        <div className="mt-5 grid gap-5 lg:grid-cols-3">
          {stats ? (
            <>
              <CachePanel s={stats.cache} hist={hist.hit} />
              <QueuePanel jobs={stats.jobs} broker={stats.broker} flags={stats.flags} hist={hist} />
              <WorkersPanel jobs={stats.jobs} />
            </>
          ) : (
            [0, 1, 2].map((i) => <div key={i} className="h-72 animate-pulse rounded-2xl bg-card" />)
          )}
        </div>
      </div>
    </div>
  );
}

/* ---------- top strip: one dot per backend process ---------- */

function runtimeHealth(rs: JobsData["runtimes"], role: string): Health {
  const mine = rs.filter((r) => r.role === role);
  if (!mine.length) return "down";
  const best = Math.min(...mine.map((r) => r.age_seconds));
  return best < 30 ? "ok" : best < 90 ? "warn" : "down";
}

function Processes({ stats }: { stats: Stats }) {
  const c = stats.cache;
  const cacheH: Health = !c.ok ? "down" : !c.data.status.enabled ? "off" : c.data.status.redisReachable ? "ok" : "down";
  const brokerH: Health = stats.broker.ok ? "ok" : stats.broker.error === "not_configured" ? "off" : "down";
  const j = stats.jobs;
  const dbH: Health = j.ok ? "ok" : j.error === "not_set_up" || j.error === "not_configured" ? "off" : "down";
  const disp: Health = j.ok ? runtimeHealth(j.data.runtimes, "dispatcher") : "off";
  const work: Health = j.ok ? runtimeHealth(j.data.runtimes, "worker") : "off";
  const items: Array<{ icon: ReactNode; label: string; h: Health; sub?: string }> = [
    { icon: <Database className="size-4" />, label: "Lesson cache", h: cacheH, sub: c.ok && c.data.status.pingMs != null ? `${c.data.status.pingMs}ms` : c.ok ? (c.data.status.enabled ? "down" : "off") : ERR(c.error) },
    { icon: <Radio className="size-4" />, label: "Broker", h: brokerH, sub: stats.broker.ok ? "" : ERR(stats.broker.error) },
    { icon: <Workflow className="size-4" />, label: "Job DB", h: dbH, sub: j.ok ? "" : ERR(j.error) },
    { icon: <Send className="size-4" />, label: "Dispatcher", h: disp },
    { icon: <Timer className="size-4" />, label: "Workers", h: work, sub: j.ok ? String(j.data.runtimes.filter((r) => r.role === "worker" && r.age_seconds < 90).length) : "" },
  ];
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
      {items.map((it) => (
        <div key={it.label} className="flex items-center gap-2.5 rounded-xl border border-border bg-card px-3.5 py-3">
          <span className="text-muted">{it.icon}</span>
          <span className="text-[13px] font-medium">{it.label}</span>
          <span className="ml-auto flex items-center gap-1.5">
            {it.sub ? <span className="font-mono text-[11px] text-muted">{it.sub}</span> : null}
            <Dot health={it.h} />
          </span>
        </div>
      ))}
    </div>
  );
}

/* ---------- panels ---------- */

function CachePanel({ s, hist }: { s: Section<CacheData>; hist: number[] }) {
  if (!s.ok) return <Panel icon={<Database className="size-4" />} title="Lesson cache" health="down"><Empty text={ERR(s.error)} /></Panel>;
  const { status, metrics } = s.data;
  if (!status.enabled) return <Panel icon={<Database className="size-4" />} title="Lesson cache" health="off"><Empty text="off" /></Panel>;
  const req = (k: string) => Object.entries(metrics.requests).filter(([key]) => key.endsWith(`:${k}`)).reduce((a, [, n]) => a + n, 0);
  const hits = req("exact_hit") + req("coalesced_hit");
  const misses = req("miss");
  const bypass = req("bypass");
  const errors = req("error_fallback") + req("wait_timeout_fallback");
  const eligible = hits + misses + errors;
  const ms = (kind: string, path: string) => metrics.avgDurationMs[`${kind}:${path}`];
  return (
    <Panel icon={<Database className="size-4" />} title="Lesson cache" health={status.redisReachable ? "ok" : "down"} note={metrics.scope === "today_utc" ? "today" : "this instance"}>
      <div className="flex items-center gap-5">
        <Ring value={eligible ? hits / eligible : null} />
        <div className="grid flex-1 grid-cols-2 gap-x-4 gap-y-3">
          <Stat label="hits" value={hits} />
          <Stat label="misses" value={misses} />
          <Stat label="bypass" value={bypass} />
          <Stat label="errors" value={errors} tone={errors ? "down" : "ok"} />
        </div>
      </div>
      <div className="mt-4 flex items-end justify-between">
        <Label>hit rate</Label>
        <Spark points={hist} color="var(--success)" />
      </div>
      <div className="mt-4 space-y-2.5">
        <Key items={[["cached", "var(--success)"], ["generated", "var(--muted)"]]} />
        {(["voice-plan", "voice-whiteboard"] as const).map((k) => (
          <SpeedRow key={k} label={k === "voice-plan" ? "plan" : "board"} cached={ms(k, "cached")} generated={ms(k, "generated")} />
        ))}
      </div>
    </Panel>
  );
}

function SpeedRow({ label, cached, generated }: { label: string; cached?: number; generated?: number }) {
  const max = Math.max(cached ?? 0, generated ?? 0, 1);
  const bar = (v: number | undefined, color: string) => (
    <div className="flex items-center gap-2">
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--hairline)]">
        <div className="h-full rounded-full transition-all" style={{ width: `${v ? Math.max(2, (v / max) * 100) : 0}%`, background: color }} />
      </div>
      <span className="w-14 text-right font-mono text-[11px] tabular-nums text-muted">{v == null ? "–" : v < 1000 ? `${v}ms` : `${(v / 1000).toFixed(1)}s`}</span>
    </div>
  );
  return (
    <div className="grid grid-cols-[44px_1fr] items-center gap-x-2 gap-y-1">
      <span className="row-span-2 text-[12px] text-muted">{label}</span>
      {bar(cached, "var(--success)")}
      {bar(generated, "var(--muted)")}
    </div>
  );
}

function QueuePanel({ jobs, broker, flags, hist }: { jobs: Section<JobsData>; broker: Section<Record<string, number>>; flags: Stats["flags"]; hist: { active: number[] } }) {
  if (!jobs.ok) return <Panel icon={<Workflow className="size-4" />} title="Job queue" health={jobs.error === "not_set_up" ? "off" : "down"}><Empty text={ERR(jobs.error)} /></Panel>;
  const d = jobs.data;
  const kinds = [
    { kind: "lesson", label: "AI Tutor", queue: "ai_generation", on: flags.lessonJobs },
    { kind: "repository", label: "Repos", queue: "repository_analysis", on: flags.repositoryJobs },
  ];
  const failedHour = Object.entries(d.last_hour).filter(([k]) => k.endsWith(":failed")).reduce((a, [, n]) => a + n, 0);
  return (
    <Panel icon={<Workflow className="size-4" />} title="Job queue" health={failedHour ? "warn" : "ok"}>
      <div className="space-y-5">
        {kinds.map((k) => {
          const n = (s: string) => d.active[`${k.kind}:${s}`] ?? 0;
          const done = d.last_hour[`${k.kind}:succeeded`] ?? 0;
          const failed = d.last_hour[`${k.kind}:failed`] ?? 0;
          const t = d.timing_last_hour[k.kind];
          const oldest = d.oldest_queued_seconds[k.kind];
          return (
            <div key={k.kind}>
              <div className="mb-2 flex items-center gap-2">
                <span className="text-[13px] font-medium">{k.label}</span>
                {!k.on ? <span className="rounded-full bg-[var(--hairline)] px-1.5 text-[10px] text-muted">off</span> : null}
                <span className="ml-auto font-mono text-[11px] tabular-nums text-muted">
                  {n("running")}▶ {n("queued")}⏳ {n("retrying") ? `${n("retrying")}↻` : ""}
                </span>
              </div>
              <StateBar queued={n("queued")} running={n("running")} retrying={n("retrying")} />
              <div className="mt-3 grid grid-cols-4 gap-2">
                <Stat label="done/h" value={done} />
                <Stat label="failed/h" value={failed} tone={failed ? "down" : "ok"} />
                <Stat label="wait" value={secs(t?.wait_p50)} small />
                <Stat label="run p95" value={secs(t?.exec_p95)} small />
              </div>
              {oldest != null && oldest > 30 ? <p className="mt-1.5 font-mono text-[11px]" style={{ color: COLORS.warn }}>oldest {secs(oldest)}</p> : null}
              <p className="sr-only">{k.queue}</p>
            </div>
          );
        })}
      </div>
      <div className="mt-4">
        <Key items={[["running", "var(--accent)"], ["queued", "var(--muted)"], ["retrying", "var(--warn)"]]} />
      </div>
      <div className="mt-5 flex items-end justify-between border-t border-border pt-4">
        <div className="flex gap-5">
          <Stat label="broker" value={broker.ok ? Object.values(broker.data).reduce((a, b) => a + b, 0) : "–"} small />
          <Stat label="outbox" value={d.outbox_pending} small tone={d.outbox_pending > 20 ? "warn" : "ok"} />
        </div>
        <Spark points={hist.active} />
      </div>
      {Object.keys(d.errors_last_hour).length ? (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {Object.entries(d.errors_last_hour).map(([code, n]) => (
            <span key={code} className="rounded-full px-2 py-0.5 font-mono text-[11px]" style={{ background: "var(--warn-soft)", color: "var(--warn)" }}>
              {code} ×{n}
            </span>
          ))}
        </div>
      ) : null}
    </Panel>
  );
}

function WorkersPanel({ jobs }: { jobs: Section<JobsData> }) {
  if (!jobs.ok) return <Panel icon={<Timer className="size-4" />} title="Processes" health="off"><Empty text={ERR(jobs.error)} /></Panel>;
  const rs = jobs.data.runtimes;
  const healthOf = (a: number): Health => (a < 30 ? "ok" : a < 90 ? "warn" : "down");
  const alive = rs.filter((r) => r.age_seconds < 90).length;
  return (
    <Panel icon={<Timer className="size-4" />} title="Processes" health={!rs.length ? "down" : alive === rs.length ? "ok" : alive ? "warn" : "down"}>
      {rs.length === 0 ? (
        <Empty text="none running" />
      ) : (
        <ul className="space-y-2">
          {rs.map((r) => (
            <li key={r.name} className="flex items-center gap-2.5 rounded-lg border border-border px-3 py-2">
              <Dot health={healthOf(r.age_seconds)} pulse />
              <span className="rounded bg-[var(--hairline)] px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted">{r.role}</span>
              <span className="min-w-0 flex-1 truncate font-mono text-[12px]" title={r.name}>
                {r.name.replace(/^(worker|dispatcher|reconciler)@/, "")}
              </span>
              <span className="font-mono text-[11px] tabular-nums text-muted">{secs(r.age_seconds)}</span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function Stat({ label, value, tone, small }: { label: string; value: ReactNode; tone?: Health; small?: boolean }) {
  return (
    <div className="flex flex-col gap-1">
      {small ? <span className="font-mono text-[15px] font-semibold tabular-nums" style={tone && tone !== "ok" ? { color: COLORS[tone] } : undefined}>{value}</span> : <Num value={value} tone={tone} />}
      <Label>{label}</Label>
    </div>
  );
}

function Key({ items }: { items: Array<[string, string]> }) {
  return (
    <div className="flex gap-3">
      {items.map(([label, color]) => (
        <span key={label} className="flex items-center gap-1 text-[10px] text-muted">
          <span className="size-1.5 rounded-full" style={{ background: color }} />
          {label}
        </span>
      ))}
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return <div className="flex h-40 items-center justify-center font-mono text-[13px] text-muted">{text}</div>;
}

/* ---------- admin login (same password as /seethrough-admin) ---------- */

function Login({ onDone }: { onDone: () => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password }) });
      if (!res.ok) {
        setError(((await res.json().catch(() => ({}))) as { error?: string }).error || "Wrong password");
        return;
      }
      onDone();
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flex min-h-dvh items-center justify-center bg-board px-4">
      <form onSubmit={submit} className="w-full max-w-xs rounded-2xl border border-border bg-card p-6 shadow-sm">
        <h1 className="font-display text-2xl font-semibold text-ink">Stats</h1>
        <Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className="mt-4 h-10" placeholder="admin password" aria-label="Admin password" required />
        {error ? <p className="mt-2 text-sm text-error">{error}</p> : null}
        <Button type="submit" className="mt-3 w-full" disabled={busy}>
          {busy ? "…" : "Open"}
        </Button>
      </form>
    </div>
  );
}
