import { MessageCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { whatsappChatUrl } from "@/lib/case-workspace";

export function WhatsAppButton({
  number,
  className,
}: {
  number: string | null;
  className?: string;
}) {
  const url = whatsappChatUrl(number);
  if (!url) return null;
  return (
    <Button asChild variant="outline" size="sm" className={className}>
      <a href={url} target="_blank" rel="noopener noreferrer">
        <MessageCircle className="mr-1.5 h-4 w-4" /> Open WhatsApp
      </a>
    </Button>
  );
}
