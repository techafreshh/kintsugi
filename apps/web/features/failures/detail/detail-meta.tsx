import type React from "react";

/** Labeled metadata cell shared by the detail header and replay summary (Teacha dt/dd). */
export function DetailMetaItem({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <dt className="text-[12px]/[16px] font-[450] text-neutral-900/66 dark:text-neutral-100/66">
        {label}
      </dt>
      <dd className="min-w-0 text-[13px]/[18px] break-words text-neutral-900 dark:text-neutral-100">
        {children}
      </dd>
    </div>
  );
}
