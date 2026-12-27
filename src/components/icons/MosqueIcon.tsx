import type { SVGProps } from "react";

/** A dome and a minaret in the line style of the Lucide icons, which have no mosque. */
export function MosqueIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={24}
      height={24}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      <path d="M2 21h20" />
      <path d="M4 21V8l2-4 2 4v13" />
      <path d="M4 11h4" />
      <path d="M11 21v-7" />
      <path d="M20 21v-7" />
      <path d="M11 14c0-3.5 4.5-4 4.5-7.5 0 3.5 4.5 4 4.5 7.5z" />
      <path d="M15.5 6.5V4" />
      <path d="M14 21v-2a1.5 1.5 0 0 1 3 0v2" />
    </svg>
  );
}
