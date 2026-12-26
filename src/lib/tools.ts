import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { PublicFailure } from "@/features/jobs/jobs";

export function redact(s: string) {
  return s
    .replace(/(https?:\/\/)[^\s/]+:[^\s/]+@/gi, "$1[redacted]@")
    .replace(/(\b(?:--password|--token|--api-key)\s+)[^\s]+/gi, "$1[redacted]")
    .replace(
      /-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)/g,
      "[redacted]",
    )
    .replace(
      /(?:postgres(?:ql)?|mongodb(?:\+srv)?|mysql):\/\/[^\s'"]+|(?:sk-|gh[pousr]_|github_pat_|AKIA|AIza)[\w-]{8,}|(?:Bearer|Authorization:\s*Basic)\s+[^\s'"]+/gi,
      "[redacted]",
    )
    .replace(
      /(\b[\w-]*(?:api[_-]?key|access[_-]?key|private[_-]?key|password|passwd|token|secret|credential|database_url)[\w-]*["']?\s*[:=]\s*)(?!process\.env\b|os\.getenv\b)(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi,
      "$1[redacted]",
    )
    .replace(
      /(?:\b[a-z]:[\\/][^\n]*|\/(?:home|Users|tmp)\/[^\s]+)/gi,
      "[local path]",
    );
}
async function execute(cmd: string, args: string[], timeout = 300000) {
  const { PATH, SystemRoot, TEMP, TMP, LANG } = process.env;
  const env = {
    NODE_ENV: process.env.NODE_ENV,
    PATH,
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) =>
      /^(https?|all|no)_proxy$/i.test(key)
    )),
    SystemRoot,
    TEMP,
    TMP,
    LANG,
    GIT_TERMINAL_PROMPT: "0",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
    GIT_ALLOW_PROTOCOL: "https",
  };
  try {
    return (
      await promisify(execFile)(cmd, args, {
        env,
        timeout,
        windowsHide: true,
        maxBuffer: 16 * 1024 * 1024,
        encoding: "utf8",
      })
    ).stdout;
  } catch (error) {
    throw commandFailure(cmd, error as NodeJS.ErrnoException);
  }
}

export function commandFailure(
  cmd: string,
  failure: { code?: string | number; stderr?: string; killed?: boolean },
) {
  const detail = failure.stderr ?? "";
  if (failure.code === "ENOENT")
    return new PublicFailure(cmd + " is missing from PATH.");
  if (/getaddrinfo|name resolution|resolve host|no such host|nodename nor servname/i.test(detail))
    return new PublicFailure(
      cmd + " could not resolve the source host. Check DNS, proxy and worker network access.",
      !/11001|ENOTFOUND|no such host|nodename nor servname/i.test(detail),
    );
  if (/private video|unavailable|sign in|not available|HTTP Error (401|403|404)/i.test(detail))
    return new PublicFailure(cmd + " cannot access this source. Check visibility and access requirements.");
  if (failure.killed || /timeout|timed out|connection reset|HTTP (?:Error )?(408|429|50[0234])/i.test(detail))
    return new PublicFailure(cmd + " timed out or encountered a temporary service error.", true);
  return new PublicFailure(cmd + " failed. Check installation, source availability and network access.");
}
export const transport = { execute };
export function run(...args: Parameters<typeof execute>) {
  return transport.execute(...args);
}
