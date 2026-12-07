import { handleApplyPost } from "@/lib/apply-handler";

export async function POST(
  request: Request,
  { params }: { params: { jobId: string } }
) {
  return handleApplyPost(request, params.jobId);
}
