import { create } from "@/lib/api";
export async function POST(request: Request) {
  return create(request);
}
