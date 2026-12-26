import type { LucideIcon, LucideProps } from "lucide-react";
import { FaWhatsapp } from "react-icons/fa";

/** The WhatsApp mark, usable anywhere a lucide icon is expected. */
function WhatsAppMark({ className, size, "aria-hidden": hidden }: LucideProps) {
  return <FaWhatsapp className={className} size={size} aria-hidden={hidden ?? true} />;
}

export const WhatsAppIcon = WhatsAppMark as unknown as LucideIcon;
