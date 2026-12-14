import { describe, expect, it } from "vitest";
import { pictureUrl } from "./browserShot";

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13];

describe("the picture of a page, on its way to the chat's field", () => {
  it("becomes the data url an attachment is, whatever shape the bytes came in", () => {
    const expected = `data:image/png;base64,${btoa(String.fromCharCode(...PNG))}`;
    expect(pictureUrl(new Uint8Array(PNG).buffer)).toBe(expected);
    expect(pictureUrl(new Uint8Array(PNG))).toBe(expected);
    expect(pictureUrl(PNG)).toBe(expected);
  });

  it("is nothing when the bytes are not a png", () => {
    expect(pictureUrl(new Uint8Array([]))).toBeNull();
    expect(pictureUrl([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0])).toBeNull();
    expect(pictureUrl(null)).toBeNull();
    expect(pictureUrl("not bytes")).toBeNull();
    expect(pictureUrl({ length: 3 })).toBeNull();
  });

  it("holds a picture larger than one call of the encoder takes at once", () => {
    const big = new Uint8Array(300_000);
    big.set(PNG);
    const url = pictureUrl(big) as string;
    expect(atob(url.slice("data:image/png;base64,".length)).length).toBe(300_000);
  });
});
