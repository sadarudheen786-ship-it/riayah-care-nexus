import { Stethoscope } from "lucide-react";

export function DoctorAvatar({ photoUrl }: { photoUrl: string | null }) {
  return photoUrl ? (
    <img
      src={photoUrl}
      alt=""
      loading="lazy"
      className="h-14 w-14 shrink-0 rounded-full border border-border object-cover object-top"
    />
  ) : (
    <span className="grid h-14 w-14 shrink-0 place-items-center rounded-full border border-border bg-primary/10 text-primary">
      <Stethoscope className="h-6 w-6" aria-hidden />
    </span>
  );
}
