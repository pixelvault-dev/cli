/**
 * The API resource for an asset ID, chosen by its prefix: `vid_` → /v1/videos,
 * `aud_` → /v1/audio, anything else (`img_`, PDFs) → /v1/images.
 */
export function assetPath(id: string): string {
  const resource = id.startsWith("vid_") ? "videos" : id.startsWith("aud_") ? "audio" : "images";
  return `/v1/${resource}/${encodeURIComponent(id)}`;
}
