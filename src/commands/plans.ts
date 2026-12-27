import { defineCommand } from "citty";
import { apiRequest } from "../lib/client.js";
import { stdout, jsonOut, formatBytes } from "../lib/output.js";

interface Allowance {
  amount: number;
  period: "month" | "lifetime" | string;
}

interface Price {
  amount: number;
  renews: boolean;
  duration_days?: number;
}

export interface Plan {
  id: string;
  name: string;
  price: number;
  pricing: { currency: string; monthly?: Price; pass_month?: Price; pass_year?: Price };
  limits: {
    storage_bytes: number | null;
    uploads_per_month: number | null;
    bandwidth_bytes_per_month: number | null;
    transforms_per_month: number | null;
    [key: string]: unknown;
  };
  allowances: {
    generation_credits?: Allowance;
    edit_credits?: Allowance;
    image_descriptions?: Allowance;
    video_optimization_seconds?: Allowance;
    media_enrichment_seconds?: Allowance;
    [key: string]: Allowance | undefined;
  };
  features: Record<string, unknown>;
}

export interface PlansData {
  plans: Plan[];
  topup_packs: unknown[];
}

const money = (n: number, currency: string) =>
  currency.toLowerCase() === "usd" ? `$${n}` : `${n} ${currency.toUpperCase()}`;
const bytes = (n: number | null | undefined) => (n == null ? "unlimited" : formatBytes(n));
const count = (n: number | null | undefined) => (n == null ? "unlimited" : n.toLocaleString("en-US"));
const per = (a: Allowance) => (a.period === "month" ? "/mo" : a.period === "lifetime" ? " total" : `/${a.period}`);
const minutes = (a: Allowance | undefined) =>
  a ? `${+(a.amount / 60).toFixed(1)} min${per(a)}` : "none";
const credits = (a: Allowance | undefined) => (a ? `${count(a.amount)}${per(a)}` : "none");

function renderPrice(p: Plan): string {
  const { currency, monthly, pass_month, pass_year } = p.pricing;
  if (!monthly && !pass_month && !pass_year) return p.price === 0 ? "free" : money(p.price, currency);
  const parts: string[] = [];
  if (monthly) parts.push(`${money(monthly.amount, currency)}/mo`);
  if (pass_month) parts.push(`${money(pass_month.amount, currency)} 30-day pass`);
  if (pass_year) parts.push(`${money(pass_year.amount, currency)} 1-year pass`);
  return parts.join(", ");
}

/** One compact block per plan: price, quotas and monthly allowances. */
export function renderPlans(d: PlansData): string[] {
  const lines: string[] = [];
  for (const p of d.plans) {
    const a = p.allowances;
    if (lines.length) lines.push("");
    lines.push(
      `${p.name} (${p.id}): ${renderPrice(p)}`,
      `  Storage ${bytes(p.limits.storage_bytes)} · Uploads ${count(p.limits.uploads_per_month)}/mo · Bandwidth ${bytes(p.limits.bandwidth_bytes_per_month)}/mo`,
      `  Transforms ${count(p.limits.transforms_per_month)}/mo · Video optimization ${minutes(a.video_optimization_seconds)} · Transcription ${minutes(a.media_enrichment_seconds)}`,
      `  AI credits: images ${credits(a.generation_credits)} · edits ${credits(a.edit_credits)} · descriptions ${credits(a.image_descriptions)}`,
    );
  }
  return lines;
}

export default defineCommand({
  meta: {
    name: "plans",
    description: "Compare plans: prices, limits and monthly allowances (no API key needed)",
  },
  args: {
    json: {
      type: "boolean",
      description: "Output the plans catalog (the API `data` object) as JSON",
      default: false,
    },
  },
  async run({ args }) {
    const res = await apiRequest<{ data: PlansData }>({ path: "/v1/plans" });
    if (args.json) {
      jsonOut(res.data);
    } else {
      for (const line of renderPlans(res.data)) stdout(line);
    }
  },
});
