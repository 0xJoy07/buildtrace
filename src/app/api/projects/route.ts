import { create } from "@/features/projects/api";
export async function POST(request: Request) {
  return create(request);
}
