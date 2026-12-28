"use client";

import { useState } from "react";
import { Monitor, Smartphone, Volume2 } from "lucide-react";
import { renderText, smsParts, UNSUBSCRIBE_LINE, voiceSeconds, type ChannelKey, type Vars } from "@/lib/outreachText";
import { cn } from "@/lib/utils";

/** Turns bare links into clickable-looking text and keeps line breaks; no HTML from the template is trusted. */
function Text({ text, className }: { text: string; className?: string }) {
  const parts = text.split(/(https?:\/\/[^\s]+)/g);
  return (
    <p className={cn("break-words whitespace-pre-wrap", className)}>
      {parts.map((p, i) =>
        /^https?:\/\//.test(p) ? (
          <span key={i} className="text-info underline underline-offset-2">
            {p}
          </span>
        ) : (
          p
        ),
      )}
    </p>
  );
}

function Phone({ children, title, dark }: { children: React.ReactNode; title: string; dark?: boolean }) {
  return (
    <div className="mx-auto w-full max-w-[300px] rounded-[2.2rem] border-[6px] border-foreground/85 bg-foreground/85 shadow-pop">
      <div className={cn("overflow-hidden rounded-[1.7rem]", dark ? "bg-[#0b141a]" : "bg-background")}>
        <div className={cn("flex items-center gap-2 px-4 pt-3 pb-2 text-xs", dark ? "bg-[#1f2c34] text-white" : "border-b bg-card")}>
          <span className={cn("grid size-7 place-items-center rounded-full text-[10px] font-bold", dark ? "bg-[#25d366] text-[#0b141a]" : "bg-brand text-brand-foreground")}>SM</span>
          <span className="font-semibold">{title}</span>
        </div>
        <div className="min-h-[320px] space-y-2 p-3">{children}</div>
      </div>
    </div>
  );
}

export function MessagePreview({
  channel,
  subject,
  body,
  vars,
  image,
  className,
}: {
  channel: ChannelKey;
  subject?: string | null;
  body: string;
  vars: Vars;
  /** Picture URL, shown for email and WhatsApp. */
  image?: string | null;
  className?: string;
}) {
  const [device, setDevice] = useState<"desktop" | "mobile">("desktop");
  const text = renderText(body, vars);
  const empty = !body.trim();

  if (channel === "whatsapp")
    return (
      <div className={className}>
        <Phone title="Success Mentorix" dark>
          <div className="mx-auto w-fit rounded-md bg-[#1f2c34] px-2 py-0.5 text-[10px] text-white/70">Today</div>
          <div className="max-w-[88%] rounded-lg rounded-tl-none bg-[#202c33] px-2.5 py-1.5 text-[13px] leading-snug text-[#e9edef] shadow">
            {image ? (
              // eslint-disable-next-line @next/next/no-img-element -- preview of an uploaded picture, sizes vary
              <img src={image} alt="Picture sent with the message" className="mb-1.5 max-h-48 w-full rounded-md object-cover" />
            ) : null}
            <Text text={empty ? "Your message appears here." : text} className={empty ? "text-white/50" : undefined} />
            <p className="mt-0.5 text-right text-[10px] text-white/50">10:30 am</p>
          </div>
        </Phone>
        <p className="mt-3 text-center text-xs text-muted-foreground">{[...text].length} / 1,024 characters</p>
      </div>
    );

  if (channel === "sms") {
    const s = smsParts(text);
    return (
      <div className={className}>
        <Phone title="SMENTX">
          <div className="max-w-[85%] rounded-2xl rounded-bl-sm bg-muted px-3 py-2 text-[13px] leading-snug">
            <Text text={empty ? "Your message appears here." : text} className={empty ? "text-muted-foreground" : undefined} />
          </div>
        </Phone>
        <p className={cn("mt-3 text-center text-xs", s.parts > 2 ? "text-warning" : "text-muted-foreground")}>
          {s.chars} characters · {s.parts} SMS {s.parts === 1 ? "part" : "parts"}
          {s.unicode ? " (Hindi or emoji: 70 characters a part)" : ""}
        </p>
      </div>
    );
  }

  if (channel === "voice") {
    const secs = voiceSeconds(text);
    return (
      <div className={cn("rounded-2xl border bg-card p-5", className)}>
        <div className="mb-3 flex items-center gap-2 text-sm font-semibold">
          <Volume2 className="size-4 text-brand" aria-hidden /> What the student hears
        </div>
        <Text text={empty ? "Your script appears here." : text} className={cn("text-[15px] leading-relaxed", empty && "text-muted-foreground")} />
        <p className={cn("mt-4 text-xs", secs > 30 ? "text-warning" : "text-muted-foreground")}>
          About {secs} seconds when read aloud{secs > 30 ? ". Try to keep it under 30." : ""}
        </p>
      </div>
    );
  }

  const subj = renderText(subject ?? "", vars);
  return (
    <div className={className}>
      <div className="mb-2 flex justify-end gap-1" role="group" aria-label="Preview size">
        {(["desktop", "mobile"] as const).map((d) => (
          <button
            key={d}
            type="button"
            onClick={() => setDevice(d)}
            aria-pressed={device === d}
            className={cn("inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-accent focus-visible:outline-2", device === d && "bg-accent text-foreground")}
          >
            {d === "desktop" ? <Monitor className="size-3.5" aria-hidden /> : <Smartphone className="size-3.5" aria-hidden />}
            {d === "desktop" ? "Desktop" : "Mobile"}
          </button>
        ))}
      </div>
      <div className={cn("mx-auto overflow-hidden rounded-xl border bg-card shadow-sm transition-[max-width]", device === "mobile" ? "max-w-[340px]" : "max-w-full")}>
        <div className="space-y-1 border-b bg-muted/40 px-4 py-3 text-xs">
          <p>
            <span className="text-muted-foreground">From</span> Success Mentorix
          </p>
          <p className="text-sm font-semibold">{subj || <span className="font-normal text-muted-foreground">Subject line</span>}</p>
        </div>
        <div className="px-4 py-4 text-sm leading-relaxed">
          {image ? (
            // eslint-disable-next-line @next/next/no-img-element -- preview of an uploaded picture, sizes vary
            <img src={image} alt="Picture sent with the email" className="mb-4 w-full rounded-lg" />
          ) : null}
          <Text text={empty ? "Your message appears here." : text} className={empty ? "text-muted-foreground" : undefined} />
          <p className="mt-6 border-t pt-3 text-xs text-muted-foreground">
            {UNSUBSCRIBE_LINE} <span className="underline">Unsubscribe</span>
          </p>
        </div>
      </div>
    </div>
  );
}
