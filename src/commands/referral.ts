import { defineCommand } from "citty";
import { apiRequest } from "../lib/client.js";
import { requireApiKey } from "../lib/config.js";
import { stdout, jsonOut, formatBytes } from "../lib/output.js";

/** GET /v1/referral `data`. */
export interface ReferralData {
  link: string;
  reward_bytes: number;
  max_bonus_bytes: number;
  bonus_storage_bytes: number;
  referrals: { pending: number; qualified: number };
  qualify_after_days: number;
}

export function renderReferral(d: ReferralData): string[] {
  const reward = formatBytes(d.reward_bytes);
  const cap = formatBytes(d.max_bonus_bytes);
  return [
    `Link:      ${d.link}`,
    `Referrals: ${d.referrals.qualified} qualified, ${d.referrals.pending} pending`,
    `Bonus:     ${formatBytes(d.bonus_storage_bytes)} of ${cap} extra storage earned`,
    d.bonus_storage_bytes >= d.max_bonus_bytes
      ? `Reward:    cap reached; new referrals no longer add storage`
      : `Reward:    when someone signs up through your link, verifies their email, uploads a file and their account is ${d.qualify_after_days} days old, you each get ${reward} of extra storage (up to ${cap}; granted daily)`,
  ];
}

export default defineCommand({
  meta: {
    name: "referral",
    description: "Show your referral link and the storage it has earned (secret key required)",
  },
  args: {
    json: {
      type: "boolean",
      description: "Output the referral object as JSON",
      default: false,
    },
    link: {
      type: "boolean",
      description: "Print only the referral link (for scripts and clipboards)",
      default: false,
    },
  },
  async run({ args }) {
    const apiKey = requireApiKey();
    const res = await apiRequest<{ data: ReferralData }>({
      path: "/v1/referral",
      auth: apiKey,
    });

    if (args.json) {
      jsonOut(res.data);
    } else if (args.link) {
      stdout(res.data.link);
    } else {
      for (const line of renderReferral(res.data)) stdout(line);
    }
  },
});
