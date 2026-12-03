"use client";

import { ArrowUpRight } from "lucide-react";
import {
  formatExperience,
  formatLocations,
  formatPostedDate,
  formatSalary,
  type JobDetail,
} from "@/lib/jobs";
import { ApplyNowButton } from "@/components/careers/JobApplicationModal";

export default function JobDetailContent({ job }: { job: JobDetail }) {
  const postedDate = formatPostedDate(job.posted_at);
  const locationText = formatLocations(job.locations);
  const experienceText = formatExperience(
    job.experience_months_min,
    job.experience_months_max,
    job.freshers_allowed
  );
  const salaryText = formatSalary(job.salary);

  return (
    <div className="sticky top-32 rounded-3xl border border-orange-100/60 bg-white p-7 shadow-card">
      <div className="text-xs uppercase tracking-[0.25em] text-gray-400">Quick details</div>
      <ul className="mt-4 space-y-3 text-sm text-gray-700">
        <li className="flex justify-between gap-4">
          <span className="text-gray-500">Location</span>
          <span className="text-right font-medium">{locationText}</span>
        </li>
        <li className="flex justify-between gap-4">
          <span className="text-gray-500">Experience</span>
          <span className="text-right font-medium">{experienceText}</span>
        </li>
        {job.work_mode && (
          <li className="flex justify-between gap-4">
            <span className="text-gray-500">Work mode</span>
            <span className="text-right font-medium">{job.work_mode.label}</span>
          </li>
        )}
        {job.employment_type && (
          <li className="flex justify-between gap-4">
            <span className="text-gray-500">Type</span>
            <span className="text-right font-medium">{job.employment_type.label}</span>
          </li>
        )}
        {salaryText && (
          <li className="flex justify-between gap-4">
            <span className="text-gray-500">Salary</span>
            <span className="text-right font-medium">{salaryText}</span>
          </li>
        )}
        <li className="flex justify-between gap-4">
          <span className="text-gray-500">Openings</span>
          <span className="text-right font-medium">{job.open_positions}</span>
        </li>
        {postedDate && (
          <li className="flex justify-between gap-4">
            <span className="text-gray-500">Posted</span>
            <span className="text-right font-medium">{postedDate}</span>
          </li>
        )}
      </ul>

      {job.skills.length > 0 && (
        <>
          <div className="mt-6 text-xs uppercase tracking-[0.25em] text-gray-400">Key skills</div>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {job.skills.map((s) => (
              <span
                key={s}
                className="rounded-full border border-orange-100/60 bg-brand-cream px-2.5 py-1 text-[11px] font-medium text-gray-600"
              >
                {s}
              </span>
            ))}
          </div>
        </>
      )}

      <ApplyNowButton className="btn-primary mt-7 w-full justify-center">
        Apply Now <ArrowUpRight className="h-4 w-4" />
      </ApplyNowButton>
      {job.alabty_url && (
        <a
          href={job.alabty_url}
          target="_blank"
          rel="noreferrer"
          className="mt-3 inline-flex w-full items-center justify-center gap-1.5 text-xs font-medium text-gray-500 hover:text-brand-orange"
        >
          Apply via Alabty Portal <ArrowUpRight className="h-3.5 w-3.5" />
        </a>
      )}
    </div>
  );
}
