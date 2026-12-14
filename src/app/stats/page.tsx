import type { Metadata } from "next";
import { StatsDashboard } from "@/components/stats/StatsDashboard";

export const metadata: Metadata = {
  title: "Stats · SeeThrough",
  robots: { index: false, follow: false },
};

/** Live view of the lesson cache, job queue and background processes (admin only). */
export default function StatsPage() {
  return <StatsDashboard />;
}
