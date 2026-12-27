/**
 * PR-ready Markdown for hosted media. GitHub and most Markdown renderers won't
 * play an MP4 hosted elsewhere, so a video is its poster linked to the
 * pixelvault.dev share page (which has a player), plus a raw MP4 link. PDFs link
 * to their share page too, a viewer: the CDN serves PDFs as downloads.
 *
 * The share-page rule is shared with the MCP server, the API's QR codes, the
 * web's share.js and the GitHub Action; change them together. PDFs in the shared
 * 24-hour projects (`playground`, `anonymous`) have no viewer page.
 */

const SHARE_PATH =
  /^https:\/\/img\.pixelvault\.dev\/((?:[A-Za-z0-9_-]{1,64}\/(?:(?:c\/[A-Za-z0-9_-]{1,64}|[A-Za-z0-9_-]{1,64})\/)?[A-Za-z0-9_-]{1,64}\.(?:png|jpe?g|gif|webp|avif|mp4|mp3|m4a|wav|ogg))|(?:(?!(?:playground|anonymous)\/)[A-Za-z0-9_-]{1,64}\/(?:(?:c\/[A-Za-z0-9_-]{1,64}|[A-Za-z0-9_-]{1,64})\/)?[A-Za-z0-9_-]{1,64}\.pdf))$/;

/** The public share page for a CDN URL, or null (signed, private `cp/`, custom domain). */
export function sharePageUrl(url: string): string | null {
  const match = SHARE_PATH.exec(url);
  if (!match) return null;
  return `https://pixelvault.dev/i/${match[1]}?utm_source=share&utm_medium=markdown&utm_campaign=cli`;
}

export function markdownLabel(name: string): string {
  return name.replace(/[[\]\\]/g, "");
}

export function imageMarkdown(url: string, label: string): string {
  const image = `![${label}](<${url}>)`;
  const page = sharePageUrl(url);
  return page ? `[${image}](<${page}>)` : image;
}

export function videoMarkdown(url: string, label: string, posterUrl?: string | null): string {
  const page = sharePageUrl(url);
  const target = page ?? url;
  const play = `▶ [Play ${label}](<${target}>)` + (page ? ` · [MP4](<${url}>)` : "");
  return posterUrl ? `[![${label}](<${posterUrl}>)](<${target}>)\n${play}` : play;
}

export interface MarkdownMedia {
  id: string;
  kind?: "image" | "document" | "video" | "audio";
  url: string;
  poster_url?: string;
  filename?: string | null;
}

/** Markdown for one file: images embed, videos show a poster, audio and PDFs link to their share page. */
export function markdownFor(media: MarkdownMedia): string {
  const label = markdownLabel(media.filename || media.id);
  switch (media.kind) {
    case "image":
      return imageMarkdown(media.url, label);
    case "video":
      return videoMarkdown(media.url, label, media.poster_url);
    case "audio":
    case "document":
      return `[${label}](<${sharePageUrl(media.url) ?? media.url}>)`;
    default:
      return `[${label}](<${media.url}>)`;
  }
}
