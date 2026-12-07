import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Briefcase, Check, Clock, IndianRupee, MapPin } from "lucide-react";
import GradientOrbs from "@/components/ui/GradientOrbs";
import {
  ApplyNowButton,
  JobApplicationModalProvider,
} from "@/components/careers/JobApplicationModal";
import { fetchJobById } from "@/lib/alabty";
import {
  formatExperience,
  formatLocations,
  formatSalary,
  sanitizeDescriptionHtml,
} from "@/lib/jobs";
import JobDetailContent from "./JobDetailContent";

export const revalidate = 120;

export async function generateMetadata({
  params,
}: {
  params: { slug: string };
}): Promise<Metadata> {
  const job = await fetchJobById(params.slug);
  if (!job) return { title: "Job not found — Quantastrat" };
  return {
    title: `${job.title} — Quantastrat Careers`,
    description: `${job.title} in ${formatLocations(job.locations)} (${formatExperience(
      job.experience_months_min,
      job.experience_months_max,
      job.freshers_allowed
    )})`,
  };
}

export default async function JobDetailPage({
  params,
}: {
  params: { slug: string };
}) {
  const job = await fetchJobById(params.slug);
  if (!job) return notFound();

  const locationText = formatLocations(job.locations);
  const experienceText = formatExperience(
    job.experience_months_min,
    job.experience_months_max,
    job.freshers_allowed
  );
  const salaryText = formatSalary(job.salary);
  const safeDescriptionHtml = sanitizeDescriptionHtml(job.description_html);
  const turnstileSiteKey =
    process.env.NEXT_PUBLIC_CLOUDFLARE_SITE_KEY ||
    process.env.VITE_CLOUDFLARE_SITE_KEY ||
    "";

  return (
    <JobApplicationModalProvider
      jobId={job.id}
      jobTitle={job.title}
      questions={job.screening_questions}
      alabtyUrl={job.alabty_url}
      turnstileSiteKey={turnstileSiteKey}
    >
      <section className="relative isolate overflow-hidden bg-hero-gradient pt-32 pb-16">
        <GradientOrbs />
        <div className="container-x relative z-10">
          <Link
            href="/careers"
            className="inline-flex items-center gap-2 text-sm text-gray-500 transition-colors hover:text-brand-orange"
          >
            <ArrowLeft className="h-4 w-4" /> All openings
          </Link>

          <div className="mt-8 flex flex-wrap items-center gap-2 text-xs">
            {job.work_mode && (
              <span className="rounded-full border border-brand-orange/20 bg-brand-orange/5 px-3 py-1 font-semibold uppercase tracking-[0.18em] text-brand-orange">
                {job.work_mode.label}
              </span>
            )}
            {job.employment_type && (
              <span className="rounded-full border border-brand-orange/20 bg-brand-orange/5 px-3 py-1 font-semibold uppercase tracking-[0.18em] text-brand-orange">
                {job.employment_type.label}
              </span>
            )}
            {job.freshers_allowed && (
              <span className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 font-semibold uppercase tracking-[0.18em] text-emerald-700">
                Freshers Welcome
              </span>
            )}
          </div>

          <h1 className="heading-xl mt-6 max-w-4xl font-bold text-brand-ink">
            {job.title}
          </h1>

          <div className="mt-8 flex flex-wrap gap-x-6 gap-y-3 text-sm text-gray-600">
            <span className="inline-flex items-center gap-2">
              <MapPin className="h-4 w-4 text-brand-orange" /> {locationText}
            </span>
            <span className="inline-flex items-center gap-2">
              <Clock className="h-4 w-4 text-brand-orange" /> {experienceText}
            </span>
            {job.employment_type && (
              <span className="inline-flex items-center gap-2">
                <Briefcase className="h-4 w-4 text-brand-orange" /> {job.employment_type.label}
              </span>
            )}
            {salaryText && (
              <span className="inline-flex items-center gap-2">
                <IndianRupee className="h-4 w-4 text-brand-orange" /> {salaryText}
              </span>
            )}
          </div>

          <div className="mt-10 flex flex-wrap gap-3">
            <ApplyNowButton className="btn-primary">
              Apply Now
            </ApplyNowButton>
          </div>
        </div>
      </section>

      <section className="relative py-16">
        <div className="container-x grid gap-12 lg:grid-cols-12">
          <div className="lg:col-span-8">
            <div className="rounded-3xl border border-orange-100/60 bg-white p-8 shadow-card md:p-10">
              <h2 className="font-display text-2xl font-bold text-brand-ink">
                Roles &amp; Responsibilities
              </h2>
              {safeDescriptionHtml ? (
                <div
                  className="mt-4 space-y-3 text-sm leading-relaxed text-gray-700 [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:space-y-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_ol]:space-y-2 [&_h3]:mt-5 [&_h3]:font-display [&_h3]:text-lg [&_h3]:font-semibold [&_h3]:text-brand-ink [&_strong]:font-semibold [&_strong]:text-brand-ink"
                  dangerouslySetInnerHTML={{ __html: safeDescriptionHtml }}
                />
              ) : (
                <p className="mt-3 text-sm text-gray-500">
                  Full role details will be shared during the screening call.
                </p>
              )}

              {job.qualifications.length > 0 && (
                <>
                  <h3 className="mt-10 font-display text-xl font-semibold text-brand-ink">
                    Qualifications
                  </h3>
                  <ul className="mt-4 space-y-3">
                    {job.qualifications.map((q) => (
                      <li key={q} className="flex items-start gap-3 text-gray-700">
                        <Check className="mt-0.5 h-4 w-4 flex-shrink-0 text-brand-orange" />
                        <span>{q}</span>
                      </li>
                    ))}
                  </ul>
                </>
              )}

              {job.about_company && (
                <>
                  <h3 className="mt-10 font-display text-xl font-semibold text-brand-ink">
                    About the Hiring Company
                  </h3>
                  <p className="mt-3 text-sm leading-relaxed text-gray-600 whitespace-pre-line">
                    {job.about_company}
                  </p>
                </>
              )}
            </div>
          </div>

          <aside className="lg:col-span-4">
            <JobDetailContent job={job} />
          </aside>
        </div>
      </section>
    </JobApplicationModalProvider>
  );
}
