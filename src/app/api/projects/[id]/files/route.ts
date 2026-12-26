import { read } from "@/features/projects/api";
export async function GET(
  _: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  return read((await params).id, true);
}
