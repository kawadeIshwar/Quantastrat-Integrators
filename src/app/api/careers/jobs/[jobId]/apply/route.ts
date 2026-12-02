import { NextResponse } from "next/server";
import { isValidUuid, submitJobApplication } from "@/lib/alabty";

const MAX_RESUME_BYTES = 10 * 1024 * 1024;
const ALLOWED_EXTENSIONS = [".pdf", ".doc", ".docx"];

export async function POST(
  request: Request,
  { params }: { params: { jobId: string } }
) {
  const { jobId } = params;
  if (!isValidUuid(jobId)) {
    return NextResponse.json({ error: "Invalid job id." }, { status: 400 });
  }

  try {
    const formData = await request.formData();
    const resume = formData.get("resume");

    if (!(resume instanceof File) || resume.size === 0) {
      return NextResponse.json({ error: "Please attach your resume (PDF, DOC, or DOCX)." }, { status: 400 });
    }

    if (resume.size > MAX_RESUME_BYTES) {
      return NextResponse.json({ error: "Resume must be 10 MB or smaller." }, { status: 400 });
    }

    const lowerName = resume.name.toLowerCase();
    if (!ALLOWED_EXTENSIONS.some((ext) => lowerName.endsWith(ext))) {
      return NextResponse.json({ error: "Resume must be a PDF, DOC, or DOCX file." }, { status: 400 });
    }

    const { status, data } = await submitJobApplication(jobId, formData);
    return NextResponse.json(data, { status });
  } catch (err) {
    console.error("Application submission proxy failed:", err);
    return NextResponse.json(
      { error: "Could not submit your application right now. Please try again." },
      { status: 500 }
    );
  }
}

