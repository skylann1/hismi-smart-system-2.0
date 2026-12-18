import fs from "node:fs";
import { NextRequest } from "next/server";
import { getToken } from "next-auth/jwt";
import { detectImageType, resolveUploadPath, PRIVATE_FOLDERS } from "@/lib/storage";

export const runtime = "nodejs";

const CONTENT_TYPES = {
  png: "image/png",
  jpg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
} as const;

const notFound = () => new Response("Not found", { status: 404 });

export async function GET(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }): Promise<Response> {
  const { path: segments } = await ctx.params;

  const target = resolveUploadPath(segments);
  if (!target) return notFound();

  const isPrivate = PRIVATE_FOLDERS.includes(segments[0]);
  if (isPrivate) {
    const token = await getToken({ req, secret: process.env.NEXT_AUTH_SECRET_TOKEN });
    if (!token) return new Response("Unauthorized", { status: 401 });
  }

  let buf: Buffer;
  try {
    buf = await fs.promises.readFile(target);
  } catch {
    return notFound();
  }

  const type = detectImageType(buf);
  if (!type) return notFound();

  return new Response(new Uint8Array(buf), {
    status: 200,
    headers: {
      "Content-Type": CONTENT_TYPES[type],
      "Cache-Control": isPrivate ? "private, max-age=3600" : "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
