"use client";
import { useState, useEffect, type FormEvent } from "react";
import type { Project, Chapter } from "@/db/schema";

async function request(path: string, options?: RequestInit) {
  const res = await fetch("/api/projects" + path, {
    cache: "no-store",
    ...options,
  });
  const data = await res.json();
  if (!res.ok) throw Error(data.error);
  return data;
}
function Guide({ markdown }: { markdown: string }) {
  // Render only generated headings, fences and timestamp links. All source stays inert.
  let fence = "",
    code: string[] = [];
  return markdown.split("\n").map((line, i) => {
    if (fence) {
      if (line !== fence) {
        code.push(line);
        return null;
      }
      fence = "";
      return (
        <pre
          key={i}
          className="my-4 overflow-x-auto rounded-lg bg-zinc-900 p-4 text-sm text-zinc-100"
        >
          {code.join("\n")}
        </pre>
      );
    }
    if (/^`{3,}$/.test(line)) {
      fence = line;
      code = [];
      return null;
    }
    if (/^#{1,3} /.test(line))
      return (
        <h3 key={i} className="mt-6 mb-2 text-lg font-semibold">
          {line.replace(/^#+ /, "")}
        </h3>
      );
    return (
      <div key={i} className="min-h-2 whitespace-pre-wrap break-words">
        {line
          .split(/(\[Watch \d+s\]\(https:\/\/youtu\.be\/[\w-]{11}\?t=\d+\))/)
          .map((part, j) =>
            j % 2 ? (
              <a
                className="underline text-teal-700"
                key={j}
                href={part.slice(part.indexOf("(") + 1, -1)}
                target="_blank"
                rel="noreferrer"
              >
                {part.split("]")[0].slice(1)}
              </a>
            ) : (
              part
            ),
          )}
      </div>
    );
  });
}
export default function Home() {
  const [id, setId] = useState("");
  const [run, setRun] = useState<Project>();
  const [guides, setGuides] = useState<Chapter[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    const key = id || new URLSearchParams(location.search).get("run");
    if (!key || !/^[a-f0-9-]{36}$/.test(key)) return;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const row = await request("/" + key, { signal });
        if (signal.aborted) return;
        setRun(row);
        if (["partial", "done"].includes(row.status)) {
          const chapters = await request("/" + key + "/files", { signal });
          if (!signal.aborted) setGuides(chapters);
        } else if (["queued", "screening", "running"].includes(row.status))
          timer = setTimeout(refresh, 2500);
      } catch (e) {
        if (!signal.aborted)
          setError((e as Error).message + " Reload to retry.");
      }
    }
    void refresh();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [id]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const body = JSON.stringify(
      Object.fromEntries(new FormData(event.currentTarget)),
    );
    try {
      const result = await request("", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
      });
      history.replaceState(null, "", "?run=" + result.id);
      setGuides([]);
      setRun(undefined);
      setId(result.id);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="mx-auto max-w-3xl px-6 py-14">
      <h1 className="text-3xl font-bold tracking-tight">BuildTrace</h1>
      <p className="mt-2 text-muted-foreground">
        Turn a coding project tutorial into a guide you can follow from an empty
        folder.
      </p>
      <form onSubmit={submit} className="my-8 grid gap-5 rounded-xl border p-6">
        <label className="grid gap-2 text-sm font-medium">
          YouTube tutorial
          <input
            name="url"
            type="url"
            required
            placeholder="https://www.youtube.com/watch?v=..."
            className="rounded-md border p-3"
          />
        </label>
        <label className="grid gap-2 text-sm font-medium">
          GitHub repository (optional)
          <input
            name="repo"
            type="url"
            placeholder="https://github.com/owner/project"
            className="rounded-md border p-3"
          />
        </label>
        <button
          disabled={busy}
          className="rounded-md bg-teal-800 p-3 font-medium text-white disabled:opacity-50"
        >
          {busy ? "Submitting..." : "Create guide"}
        </button>
      </form>
      {error && (
        <p role="alert" className="text-red-600">
          {error}
        </p>
      )}
      {run && (
        <section
          aria-live="polite"
          className="grid gap-2 rounded-lg bg-muted p-5"
        >
          <h2 className="font-semibold">{run.title || run.videoId}</h2>
          <p>
            {run.mode === "repo" ? "Repository" : "Video only"} / {run.status}{" "}
            {run.stage !== run.status && " - " + run.stage}
          </p>
          {!!run.total && (
            <p>
              {run.done} of {run.total} chapters written
            </p>
          )}
          {run.reason && (
            <p>
              {run.verdict} - {run.reason}
            </p>
          )}
          {run.error && <p className="text-red-600">{run.error}</p>}
          {run.status === "queued" && <p>Waiting for the local worker.</p>}
          {run.status === "partial" && (
            <p>Missing steps are listed at the top of the guide.</p>
          )}
        </section>
      )}
      {guides.map((c) => (
        <article key={c.idx} className="border-b py-6 leading-7">
          <Guide markdown={c.markdown} />
        </article>
      ))}
    </main>
  );
}
