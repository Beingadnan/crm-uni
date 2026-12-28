// Campaign pictures: stored privately in Blob, served to email clients and WhatsApp through /media/outreach/<name>.

export const IMAGE_MAX = 4 * 1024 * 1024; // under Vercel's 4.5 MB body limit and WhatsApp's 5 MB image limit
const NAME = /^[A-Za-z0-9_-]{1,120}\.(jpg|png)$/;
export const IMAGE_PATH = /^outreach\/[A-Za-z0-9_-]{1,120}\.(jpg|png)$/;

/** Only email and WhatsApp messages can carry a picture. */
export const channelTakesImage = (channel: string) => channel === "email" || channel === "whatsapp";

/** JPG and PNG only: the two formats WhatsApp accepts for image headers. Trusts the bytes, not the name. */
export function sniffImage(b: Uint8Array): { mime: string; ext: "jpg" | "png" } | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { mime: "image/jpeg", ext: "jpg" };
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { mime: "image/png", ext: "png" };
  return null;
}

export const imageName = (path: string) => (IMAGE_PATH.test(path) ? path.slice("outreach/".length) : null);
export const pathFromName = (name: string) => (NAME.test(name) ? `outreach/${name}` : null);

/** Relative link for previews inside the CRM; the sender adds the site address for real messages. */
export const imageSrc = (path: string | null | undefined) => {
  const n = path ? imageName(path) : null;
  return n ? `/media/outreach/${n}` : null;
};
