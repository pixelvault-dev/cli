import { defineCommand } from "citty";
import { apiRequest } from "../lib/client.js";
import { requireApiKey } from "../lib/config.js";
import { CliError } from "../lib/errors.js";
import { stdout, stderr, jsonOut } from "../lib/output.js";
import { explainBillingError } from "./billing.js";

const PLANS = ["personal", "studio"] as const;
const BILLING_MODES = ["monthly", "pass_month", "pass_year"] as const;
/** Plans the API no longer sells; named so an old script gets told what replaced them. */
const RETIRED_PLANS = ["starter", "pro"];

export default defineCommand({
  meta: {
    name: "upgrade",
    description:
      "Print a Stripe Checkout URL to subscribe to a paid plan (live key required; nothing is charged until you pay). " +
      "personal ($5/mo): one site that needs more than Free (5 GB storage, 25 GB bandwidth/mo that pauses at the limit, " +
      "no custom domain or webhooks, AI at Free's allowances). studio ($15/mo): a custom domain, webhooks, 3 projects, " +
      "full AI allowances, and 100 GB bandwidth/mo that never pauses",
  },
  args: {
    plan: {
      type: "positional",
      description: `Plan to buy: ${PLANS.join(" | ")}`,
      required: true,
    },
    billing: {
      type: "string",
      description:
        "monthly (default subscription), pass_month (30-day prepaid pass, no renewal) or pass_year (365-day prepaid pass, no renewal)",
    },
    json: {
      type: "boolean",
      description: "Output { url } as JSON",
      default: false,
    },
  },
  async run({ args }) {
    const plan = String(args.plan);
    if (!(PLANS as readonly string[]).includes(plan)) {
      const retired = RETIRED_PLANS.includes(plan.toLowerCase())
        ? ` The Starter and Pro plans were replaced by Personal ($5/mo) and Studio ($15/mo).`
        : "";
      throw new CliError(
        `Unknown plan "${plan}".${retired} Choose one of: ${PLANS.join(", ")} ` +
          "(personal for more storage and bandwidth on one site; studio for a custom domain, webhooks, several projects or full AI allowances).",
        1
      );
    }
    const billing = typeof args.billing === "string" ? args.billing : undefined;
    if (billing !== undefined && !(BILLING_MODES as readonly string[]).includes(billing)) {
      throw new CliError(`Invalid --billing "${billing}". Use one of: ${BILLING_MODES.join(", ")}.`, 1);
    }
    const apiKey = requireApiKey();
    let res: { url: string };
    try {
      res = await apiRequest<{ url: string }>({
        method: "POST",
        path: "/v1/billing/checkout",
        body: billing === undefined ? { plan } : { plan, billing },
        auth: apiKey,
      });
    } catch (err) {
      explainBillingError(err);
    }

    if (args.json) {
      jsonOut({ url: res.url });
    } else {
      stdout(res.url);
      stderr(
        "Open this link to complete payment. The plan changes once Stripe confirms — check with `pixelvault usage`."
      );
    }
  },
});
