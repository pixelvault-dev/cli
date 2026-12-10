import { createReadStream, statSync } from "node:fs";
import { basename, extname } from "node:path";
import { Readable } from "node:stream";
import { apiRequest } from "./client.js";
import { CliError } from "./errors.js";

/** No plan accepts a larger video, by any upload path (Free allows 25 MB; the API enforces each plan's limit). */
const VIDEO_MAX_BYTES = 100_000_000;

export interface VideoSocialOptimization {
  preset: "social";
  status: "not_requested" | "pending" | "processing" | "complete" | "failed" | "not_needed";
  source?: "original" | "derived";
  url?: string;
  size?: number | null;
  error?: { code: string; message: string };
}

export type VideoEnrichmentStatus =
  | "not_requested"
  | "pending"
  | "processing"
  | "complete"
  | "failed";

export interface VideoEnrichment {
  job_id?: string;
  status: VideoEnrichmentStatus;
  requested_at?: string;
  completed_at?: string | null;
  transcript?: {
    status: "complete" | "skipped";
    text_url?: string;
    vtt_url?: string;
    segments_url?: string;
    language?: string | null;
    languages?: string[];
    model?: string | null;
    segment_count?: number;
    notes_url?: string;
    chapters_url?: string;
    chapter_count?: number;
    reason?: "no_audio";
  };
  storyboard?: {
    status: "complete";
    index_url?: string;
    frame_count: number;
    sheets: {
      url?: string;
      start_seconds: number;
      end_seconds: number;
      frame_count: number;
    }[];
  } | null;
  error?: { code: string; message: string };
}

export interface VideoData {
  id: string;
  kind: "video";
  url: string;
  original_url: string;
  branded_url?: string;
  social_ready_url?: string;
  poster_url?: string;
  /** Poster-frame outcome; `skipped` when the monthly video-optimization allowance is used up. */
  poster?: {
    status: string;
    error?: { code: string; message: string; used_seconds?: number; limit_seconds?: number };
  } | null;
  visibility: "public" | "private";
  mime_type: "video/mp4";
  size: number;
  filename: string;
  created_at: string;
  signed_expires?: number;
  width: number | null;
  height: number | null;
  duration_seconds: number | null;
  video_codec: string | null;
  audio_codec: string | null;
  has_audio: boolean | null;
  fast_start: boolean | null;
  social_compatible: boolean | null;
  compatibility_warnings: { code: string; message: string }[];
  /** What normalize-on-ingest did; null for an MP4 uploaded without --normalize. */
  normalization?: {
    status: "converted" | "remuxed" | "unchanged" | "skipped";
    from: "mp4" | "mov" | "webm" | "gif";
    seconds?: number;
    reason?: "too_long" | "too_large" | "limit_reached" | "unavailable" | "failed";
  } | null;
  social_optimization: VideoSocialOptimization;
  enrichment: VideoEnrichment;
}

export interface VideoUploadOptions {
  private?: boolean;
  signExpiresIn?: number | null;
  socialReady?: boolean;
  /** Ask the API to make an MP4 play everywhere (MOV/WebM/GIF are always converted). */
  normalize?: boolean;
}

/**
 * Content-Type for a local video file, by extension. MOV and WebM are converted
 * to MP4 by the API; a GIF only goes to the video endpoint with --normalize
 * (otherwise it is an image upload).
 */
export function localVideoContentType(filePath: string, normalize = false): string | null {
  const ext = extname(filePath).toLowerCase();
  if (ext === ".mp4") return "video/mp4";
  if (ext === ".mov") return "video/quicktime";
  if (ext === ".webm") return "video/webm";
  if (ext === ".gif" && normalize) return "image/gif";
  return null;
}

export function isRemoteVideoUrl(value: string): boolean {
  try {
    const protocol = new URL(value).protocol;
    return protocol === "https:" || protocol === "http:";
  } catch {
    return false;
  }
}

/** Ask PixelVault to import a video directly from a public URL (MOV/WebM are converted to MP4). */
export async function uploadVideoUrl(
  sourceUrl: string,
  apiKey: string,
  options: VideoUploadOptions = {},
): Promise<VideoData> {
  const { data } = await apiRequest<{ data: VideoData }>({
    method: "POST",
    path: "/v1/videos",
    auth: apiKey,
    body: {
      url: sourceUrl,
      visibility: options.private ? "private" : "public",
      ...(options.signExpiresIn ? { sign_expires_in: options.signExpiresIn } : {}),
      ...(options.socialReady ? { social_ready: true } : {}),
      ...(options.normalize ? { normalize: true } : {}),
    },
  });
  return data;
}

/** Upload one video file without buffering it in the CLI process. */
export async function uploadVideoFile(
  filePath: string,
  apiKey: string,
  options: VideoUploadOptions = {},
): Promise<VideoData> {
  const stat = statSync(filePath);
  if (!stat.isFile() || stat.size <= 0) {
    throw new CliError("Video must be a non-empty file.", 1);
  }
  if (stat.size > VIDEO_MAX_BYTES) {
    throw new CliError(
      `Video is ${stat.size.toLocaleString("en-US")} bytes. No plan accepts videos over 100 MB (25 MB on Free); compress or trim it first.`,
      1,
    );
  }

  const { data } = await apiRequest<{ data: VideoData }>({
    method: "POST",
    path: "/v1/videos",
    auth: apiKey,
    rawBody: Readable.toWeb(createReadStream(filePath)) as ReadableStream<Uint8Array>,
    headers: {
      "Content-Type": localVideoContentType(filePath, true) ?? "video/mp4",
      "Content-Length": String(stat.size),
      "X-PixelVault-Filename": encodeURIComponent(basename(filePath)),
      "X-PixelVault-Visibility": options.private ? "private" : "public",
      ...(options.socialReady ? { "X-PixelVault-Social-Ready": "true" } : {}),
      ...(options.normalize ? { "X-PixelVault-Normalize": "true" } : {}),
      ...(options.signExpiresIn
        ? { "X-PixelVault-Sign-Expires-In": String(options.signExpiresIn) }
        : {}),
    },
  });
  return data;
}
