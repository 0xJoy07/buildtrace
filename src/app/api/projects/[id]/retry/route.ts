import { retry } from "@/features/projects/api";

export async function POST(
  _: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  return retry((await params).id);
}
