import { describe, expect, it } from "vitest";
import { imageMarkdown, markdownFor, sharePageUrl, videoMarkdown } from "../../src/lib/markdown.js";

const PAGE = (path: string) =>
  `https://pixelvault.dev/i/${path}?utm_source=share&utm_medium=markdown&utm_campaign=cli`;

describe("sharePageUrl", () => {
  it("maps public CDN paths, including folders and public collections", () => {
    expect(sharePageUrl("https://img.pixelvault.dev/prj_a/vid_b.mp4")).toBe(PAGE("prj_a/vid_b.mp4"));
    expect(sharePageUrl("https://img.pixelvault.dev/prj_a/icons/img_b.png")).toBe(PAGE("prj_a/icons/img_b.png"));
    expect(sharePageUrl("https://img.pixelvault.dev/prj_a/c/col_1/img_b.jpeg")).toBe(PAGE("prj_a/c/col_1/img_b.jpeg"));
  });

  it("has no page for signed, private, custom-domain or unsupported URLs", () => {
    expect(sharePageUrl("https://img.pixelvault.dev/prj_a/vid_b.mp4?token=x")).toBeNull();
    expect(sharePageUrl("https://img.pixelvault.dev/prj_a/cp/col_1/img_b.png")).toBeNull();
    expect(sharePageUrl("https://media.example.com/prj_a/img_b.png")).toBeNull();
    expect(sharePageUrl("https://img.pixelvault.dev/prj_a/img_b.svg")).toBeNull();
  });

  it("gives saved PDFs a viewer page, but not PDFs in the shared 24-hour projects", () => {
    expect(sharePageUrl("https://img.pixelvault.dev/prj_a/doc_b.pdf")).toBe(PAGE("prj_a/doc_b.pdf"));
    expect(sharePageUrl("https://img.pixelvault.dev/prj_a/c/col_1/doc_b.pdf")).toBe(PAGE("prj_a/c/col_1/doc_b.pdf"));
    expect(sharePageUrl("https://img.pixelvault.dev/anonymous/doc_b.pdf")).toBeNull();
    expect(sharePageUrl("https://img.pixelvault.dev/playground/doc_b.pdf")).toBeNull();
    expect(sharePageUrl("https://img.pixelvault.dev/anonymous/img_b.png")).toBe(PAGE("anonymous/img_b.png"));
  });
});

describe("markdown", () => {
  it("public video with poster: poster linked to the share page, play line with MP4 link", () => {
    expect(markdownFor({
      id: "vid_b",
      kind: "video",
      url: "https://img.pixelvault.dev/prj_a/vid_b.mp4",
      poster_url: "https://img.pixelvault.dev/prj_a/vid_b_poster.jpg",
      filename: "demo.mp4",
    })).toBe(
      `[![demo.mp4](<https://img.pixelvault.dev/prj_a/vid_b_poster.jpg>)](<${PAGE("prj_a/vid_b.mp4")}>)\n` +
      `▶ [Play demo.mp4](<${PAGE("prj_a/vid_b.mp4")}>) · [MP4](<https://img.pixelvault.dev/prj_a/vid_b.mp4>)`,
    );
  });

  it("private/signed video targets the signed URL with no MP4 suffix", () => {
    const url = "https://img.pixelvault.dev/prj_a/vid_b.mp4?token=abc&expires=1";
    expect(videoMarkdown(url, "demo.mp4", "https://img.pixelvault.dev/p.jpg?token=abc")).toBe(
      `[![demo.mp4](<https://img.pixelvault.dev/p.jpg?token=abc>)](<${url}>)\n▶ [Play demo.mp4](<${url}>)`,
    );
  });

  it("video without poster is only the play line", () => {
    expect(videoMarkdown("https://img.pixelvault.dev/prj_a/vid_b.mp4", "demo.mp4")).toBe(
      `▶ [Play demo.mp4](<${PAGE("prj_a/vid_b.mp4")}>) · [MP4](<https://img.pixelvault.dev/prj_a/vid_b.mp4>)`,
    );
  });

  it("public image links to its share page; signed and custom-domain images do not", () => {
    expect(imageMarkdown("https://img.pixelvault.dev/prj_a/img_b.png", "a.png")).toBe(
      `[![a.png](<https://img.pixelvault.dev/prj_a/img_b.png>)](<${PAGE("prj_a/img_b.png")}>)`,
    );
    expect(imageMarkdown("https://img.pixelvault.dev/prj_a/img_b.png?token=x", "a.png")).toBe(
      "![a.png](<https://img.pixelvault.dev/prj_a/img_b.png?token=x>)",
    );
    expect(imageMarkdown("https://cdn.example.com/prj_a/img_b.png", "a.png")).toBe(
      "![a.png](<https://cdn.example.com/prj_a/img_b.png>)",
    );
  });

  it("strips brackets and backslashes from the label, falling back to the id", () => {
    expect(markdownFor({ id: "doc_1", kind: "document", url: "https://x.test/d.pdf", filename: "[a]\\b.pdf" }))
      .toBe("[ab.pdf](<https://x.test/d.pdf>)");
    expect(markdownFor({ id: "doc_1", kind: "document", url: "https://x.test/d.pdf", filename: null }))
      .toBe("[doc_1](<https://x.test/d.pdf>)");
  });

  it("audio links to its share page", () => {
    expect(markdownFor({ id: "aud_1", kind: "audio", url: "https://img.pixelvault.dev/prj_a/aud_1.mp3", filename: "s.mp3" }))
      .toBe(`[s.mp3](<${PAGE("prj_a/aud_1.mp3")}>)`);
  });

  it("a PDF links to its viewer page, or to the file when it has none", () => {
    expect(markdownFor({ id: "doc_1", kind: "document", url: "https://img.pixelvault.dev/prj_a/doc_1.pdf", filename: "menu.pdf" }))
      .toBe(`[menu.pdf](<${PAGE("prj_a/doc_1.pdf")}>)`);
    expect(markdownFor({ id: "doc_1", kind: "document", url: "https://img.pixelvault.dev/anonymous/doc_1.pdf", filename: "menu.pdf" }))
      .toBe("[menu.pdf](<https://img.pixelvault.dev/anonymous/doc_1.pdf>)");
  });
});
