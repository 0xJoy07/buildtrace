import { z } from "zod";
const body = z
  .object({
    url: z.string().trim().max(2048),
    repo: z.string().trim().max(256).nullish(),
  })
  .strict();
export function input(value: unknown) {
  const { url, repo } = body.parse(value);
  const u = new URL(url);
  if (
    u.protocol !== "https:" ||
    u.username ||
    u.password ||
    u.port ||
    u.searchParams.has("list") ||
    u.searchParams.getAll("v").length > 1
  )
    throw Error();
  const videoId =
    u.hostname === "youtu.be"
      ? u.pathname.slice(1)
      : /^(?:(?:www|m)\.)?youtube\.com$/.test(u.hostname) &&
          u.pathname === "/watch"
        ? u.searchParams.get("v")
        : null;
  if (!videoId || !/^[\w-]{11}$/.test(videoId)) throw Error();
  const github = repo?.replace(/\/$/, "").replace(/\.git$/, "") || null;
  if (repo && !github) throw Error();
  if (
    github &&
    !/^https:\/\/github\.com\/[A-Za-z0-9][A-Za-z0-9-]{0,38}\/(?!\.\.?$)[\w.-]{1,100}$/.test(
      github,
    )
  )
    throw Error();
  return {
    videoId,
    url: "https://www.youtube.com/watch?v=" + videoId,
    repo: github,
    mode: github ? ("repo" as const) : ("video" as const),
  };
}
