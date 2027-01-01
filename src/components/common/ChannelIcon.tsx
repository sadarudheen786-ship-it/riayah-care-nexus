import { Facebook, Instagram, MessageCircle } from "lucide-react";
import { CHANNEL_LABELS, type PatientChannel } from "@/lib/social/channels";
import { cn } from "@/lib/utils";

const ICON = { whatsapp: MessageCircle, instagram: Instagram, facebook: Facebook };

/** Where the patient writes. `isNamed` is for an icon without its name next to it. */
export function ChannelIcon({
  channel,
  isNamed = false,
  className,
}: {
  channel: PatientChannel | null;
  isNamed?: boolean;
  className?: string;
}) {
  if (!channel) return null;
  const Icon = ICON[channel];
  const label = CHANNEL_LABELS[channel];
  return (
    <span className="inline-flex shrink-0" title={isNamed ? label : undefined}>
      <Icon className={cn("h-4 w-4", className)} aria-hidden />
      {isNamed ? <span className="sr-only">{label}</span> : null}
    </span>
  );
}
