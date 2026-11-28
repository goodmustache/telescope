import { describe, expect, it } from "vitest";
import { listFiles, ROOT } from "./helpers.ts";

const IMAGE = /\.(png|jpe?g|gif|webp|avif|svg|ico|bmp|tiff?|heic)$/i;

// Every image in the repository must be original project art. Add new files
// here only after confirming they are not Paizo artwork, logos or trade dress.
const ALLOWED_IMAGES = ["apps/web/static/favicon.svg"];

describe("artwork", () => {
  it("[LEGAL-004] the repository contains no image assets except our own icons", () => {
    const images = listFiles(ROOT).filter((f) => IMAGE.test(f));
    expect(images).toEqual(ALLOWED_IMAGES);
  });
});
