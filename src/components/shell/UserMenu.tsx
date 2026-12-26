"use client";

import Link from "next/link";
import { Bell, LifeBuoy, LogOut, Target } from "lucide-react";
import { signOut } from "@/app/actions-auth";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

export function UserMenu({ name, email, role, personal = false, helpDesk = false, partner = false }: { name: string; email: string; role: string; personal?: boolean; helpDesk?: boolean; partner?: boolean }) {
  const initials = name.split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase()).join("");
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" className="h-9 gap-2 px-1.5" aria-label="Account">
          <Avatar className="size-7">
            <AvatarFallback className="bg-primary text-xs text-primary-foreground">{initials}</AvatarFallback>
          </Avatar>
          <span className="hidden text-sm md:inline">{name.split(" ")[0]}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel className="font-normal">
          <p className="font-medium">{name}</p>
          <p className="text-xs text-muted-foreground">{email}</p>
          <p className="text-xs text-muted-foreground">{role}</p>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {personal ? (
          <>
            <DropdownMenuItem asChild>
              <Link href="/today#my-progress">
                <Target /> My target and progress
              </Link>
            </DropdownMenuItem>
            {!helpDesk ? (
              <DropdownMenuItem asChild>
                <Link href="/help">
                  <LifeBuoy /> My help requests
                </Link>
              </DropdownMenuItem>
            ) : null}
          </>
        ) : null}
        {helpDesk ? (
          <DropdownMenuItem asChild>
            <Link href="/help">
              <LifeBuoy /> Help requests
            </Link>
          </DropdownMenuItem>
        ) : null}
        {partner ? (
          <DropdownMenuItem asChild>
            <Link href="/partner/profile">
              <Target /> My profile
            </Link>
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem asChild>
          <Link href="/notifications">
            <Bell /> Notifications
          </Link>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => void signOut()}>
          <LogOut /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
