import { defineCommand } from "citty";
import { apiRequest } from "../lib/client.js";
import { requireApiKey } from "../lib/config.js";
import { CliError } from "../lib/errors.js";
import { stdout, jsonOut } from "../lib/output.js";

const PERIODS = ["7", "30", "90"];

interface ViewsFile {
  id: string;
  filename: string | null;
  mime_type: string | null;
  url: string | null;
  thumbnail_url: string | null;
}

/** GET /v1/images/views `data`. */
export interface ViewsData {
  days: number;
  since: string;
  until: string;
  total: number;
  previous_total: number | null;
  daily: Array<{ date: string; sites: number; direct: number }>;
  sites: Array<{ host: string; views: number }>;
  sites_count: number;
  other_sites: number;
  direct: number;
  countries: Array<{ country: string; views: number }>;
  files?: Array<ViewsFile & { views: number; top_site: string | null }>;
  file?: ViewsFile;
  per_file_since: string;
}

const n = (v: number) => v.toLocaleString("en-US");

function change(total: number, previous: number | null): string {
  if (previous === null) return "";
  if (previous === 0) return total > 0 ? " (new)" : "";
  const pct = Math.round(((total - previous) / previous) * 100);
  return ` (${pct >= 0 ? "+" : ""}${pct}% vs the ${n(previous)} before)`;
}

/** The report as readable lines. Counts are sampled estimates, hence "about". */
export function renderViews(d: ViewsData): string[] {
  const subject = d.file ? `${d.file.filename ?? d.file.id}` : "Your files";
  const lines = [`${subject}: about ${n(d.total)} views in the last ${d.days} days, since ${d.since}${change(d.total, d.previous_total)}`];
  if (d.file && d.since < d.per_file_since) {
    lines.push(`Per-file counts start on ${d.per_file_since}.`);
  }
  if (d.total === 0) return lines;

  const width = Math.max(6, ...d.sites.map((s) => s.host.length));
  lines.push("", "Where:");
  for (const s of d.sites) lines.push(`  ${s.host.padEnd(width)}  ${n(s.views)}`);
  if (d.other_sites > 0) lines.push(`  ${"other".padEnd(width)}  ${n(d.other_sites)}`);
  if (d.direct > 0) lines.push(`  ${"direct".padEnd(width)}  ${n(d.direct)}`);

  if (d.countries.length > 0) {
    lines.push("", `Countries: ${d.countries.map((c) => `${c.country} ${n(c.views)}`).join(", ")}`);
  }

  if (d.files && d.files.length > 0) {
    lines.push("", "Most viewed:");
    for (const f of d.files) {
      const name = f.filename ?? "(deleted)";
      lines.push(`  ${n(f.views).padStart(7)}  ${f.id}  ${name}${f.top_site ? `  (top: ${f.top_site})` : ""}`);
    }
  }
  return lines;
}

export default defineCommand({
  meta: {
    name: "views",
    description:
      "Show how often your files were viewed: total, sites, countries and most viewed files (secret key required)",
  },
  args: {
    days: {
      type: "string",
      description: "Period ending today: 7, 30 or 90 (90 needs Personal or Studio)",
      default: "30",
    },
    file: {
      type: "string",
      description: "Report on one file (its id, e.g. img_abc123)",
    },
    json: {
      type: "boolean",
      description: "Output the report as JSON",
      default: false,
    },
  },
  async run({ args }) {
    const days = String(args.days);
    if (!PERIODS.includes(days)) {
      throw new CliError("--days must be 7, 30 or 90.");
    }
    const apiKey = requireApiKey();
    const query = new URLSearchParams({ days });
    if (args.file) query.set("file", String(args.file));

    const res = await apiRequest<{ data: ViewsData }>({
      path: `/v1/images/views?${query}`,
      auth: apiKey,
    });

    if (args.json) {
      jsonOut(res.data);
    } else {
      for (const line of renderViews(res.data)) stdout(line);
    }
  },
});
