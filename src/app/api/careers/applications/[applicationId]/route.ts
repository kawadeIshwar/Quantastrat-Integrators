import { NextResponse } from "next/server";
import { fetchApplicationStatus, isValidUuid } from "@/lib/alabty";
import { releaseReservationByApplicationId } from "@/lib/application-guard";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  { params }: { params: { applicationId: string } }
) {
  const { applicationId } = params;
  if (!isValidUuid(applicationId)) {
    return NextResponse.json({ error: "Invalid application id." }, { status: 400 });
  }

  try {
    const { status, data } = await fetchApplicationStatus(applicationId);
    if (
      status >= 200 &&
      status < 300 &&
      (data as { status?: string } | null)?.status === "failed"
    ) {
      await releaseReservationByApplicationId(applicationId).catch(() => undefined);
    }
    return NextResponse.json(data, {
      status,
      headers: {
        "Cache-Control": "no-store, no-cache, must-revalidate",
      },
    });
  } catch (err) {
    console.error("Application status proxy failed:", err);
    return NextResponse.json(
      { error: "Unable to check application status right now." },
      { status: 500 }
    );
  }
}
