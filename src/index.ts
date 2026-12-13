import { defineCommand } from "citty";
import { runCli } from "./lib/run.js";
import { VERSION } from "./lib/client.js";

const main = defineCommand({
  meta: {
    name: "pixelvault",
    version: VERSION,
    description: "CLI for PixelVault — agent-first media hosting",
  },
  subCommands: {
    register: () => import("./commands/register.js").then((m) => m.default),
    login: () => import("./commands/login.js").then((m) => m.default),
    upload: () => import("./commands/upload.js").then((m) => m.default),
    save: () => import("./commands/save.js").then((m) => m.default),
    generate: () => import("./commands/generate.js").then((m) => m.default),
    list: () => import("./commands/list.js").then((m) => m.default),
    tags: () => import("./commands/tags.js").then((m) => m.default),
    describe: () => import("./commands/describe.js").then((m) => m.default),
    optimize: () => import("./commands/optimize.js").then((m) => m.default),
    "optimize-video": () => import("./commands/optimize-video.js").then((m) => m.default),
    "generate-poster": () => import("./commands/generate-poster.js").then((m) => m.default),
    "enrich-video": () => import("./commands/enrich-video.js").then((m) => m.default),
    digest: () => import("./commands/digest.js").then((m) => m.default),
    audio: () => import("./commands/audio.js").then((m) => m.default),
    get: () => import("./commands/get.js").then((m) => m.default),
    "sign-url": () => import("./commands/sign-url.js").then((m) => m.default),
    qr: () => import("./commands/qr.js").then((m) => m.default),
    meta: () => import("./commands/meta.js").then((m) => m.default),
    visibility: () => import("./commands/visibility.js").then((m) => m.default),
    delete: () => import("./commands/delete.js").then((m) => m.default),
    export: () => import("./commands/export.js").then((m) => m.default),
    usage: () => import("./commands/usage.js").then((m) => m.default),
    referral: () => import("./commands/referral.js").then((m) => m.default),
    plans: () => import("./commands/plans.js").then((m) => m.default),
    views: () => import("./commands/views.js").then((m) => m.default),
    keys: () => import("./commands/keys.js").then((m) => m.default),
    presets: () => import("./commands/presets.js").then((m) => m.default),
    webhooks: () => import("./commands/webhooks.js").then((m) => m.default),
    domains: () => import("./commands/domains.js").then((m) => m.default),
    migrations: () => import("./commands/migrations.js").then((m) => m.default),
    "share-link": () => import("./commands/share-link.js").then((m) => m.default),
    upgrade: () => import("./commands/upgrade.js").then((m) => m.default),
    billing: () => import("./commands/billing.js").then((m) => m.default),
    whoami: () => import("./commands/whoami.js").then((m) => m.default),
    config: () => import("./commands/config.js").then((m) => m.default),
  },
});

void runCli(main);
