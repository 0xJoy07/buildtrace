export function Guide({ markdown }: { markdown: string }) {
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
