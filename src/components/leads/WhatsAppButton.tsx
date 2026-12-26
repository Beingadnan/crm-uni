"use client";

import { MessageCircle } from "lucide-react";
import { whatsappAction } from "@/app/actions/leads";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { whatsappLink } from "@/lib/format";

/** Opens WhatsApp with a ready message the counsellor picks; the message is logged on the lead. */
export function WhatsAppButton({
  leadId,
  phone,
  messages,
  size = "default",
  compact = false,
}: {
  leadId: string;
  phone: string | null;
  messages: { name: string; text: string }[];
  size?: "default" | "sm";
  compact?: boolean;
}) {
  if (!phone) return null;
  const open = (text: string) => {
    window.open(whatsappLink(phone, text) ?? "#", "_blank", "noopener,noreferrer");
    void whatsappAction(leadId, text);
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size={compact ? "icon-sm" : size} aria-label="WhatsApp" className={compact ? "text-success" : undefined}>
          <MessageCircle className="text-success" /> {compact ? null : "WhatsApp"}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuLabel>Pick a message</DropdownMenuLabel>
        {messages.map((m) => (
          <DropdownMenuItem key={m.name} onSelect={() => open(m.text)} className="flex flex-col items-start gap-0.5">
            <span className="font-medium">{m.name}</span>
            <span className="line-clamp-2 text-xs text-muted-foreground">{m.text}</span>
          </DropdownMenuItem>
        ))}
        <DropdownMenuItem onSelect={() => open("")}>Blank message</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
