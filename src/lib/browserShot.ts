/** The first bytes every png starts with. */
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/**
 * The picture of a page as the data url an attachment of the chat's
 * field is, or nothing when what came is not a png. The shell already
 * checked the bytes (domain::browser_shot); this is the window reading
 * what it was handed before showing it.
 */
export function pictureUrl(bytes: unknown): string | null {
  let view: Uint8Array;
  if (bytes instanceof ArrayBuffer) view = new Uint8Array(bytes);
  else if (bytes instanceof Uint8Array) view = bytes;
  else if (Array.isArray(bytes) && bytes.every((b) => Number.isInteger(b) && b >= 0 && b <= 255)) view = Uint8Array.from(bytes as number[]);
  else return null;
  if (view.length < PNG.length || PNG.some((b, i) => view[i] !== b)) return null;
  // In pieces: one call with every byte as an argument overflows the stack.
  let binary = "";
  for (let i = 0; i < view.length; i += 0x8000) binary += String.fromCharCode(...view.subarray(i, i + 0x8000));
  return `data:image/png;base64,${btoa(binary)}`;
}
