export function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <main className="grid min-h-screen place-items-center bg-sidebar p-6">
      <div className="flex w-full max-w-sm flex-col gap-5 rounded-2xl border bg-card p-7 text-card-foreground shadow-xl">
        <div className="flex items-center gap-3">
          <span className="grid size-10 place-items-center rounded-xl bg-brand text-sm font-bold text-brand-foreground" aria-hidden>
            SM
          </span>
          <div>
            <p className="font-display text-lg font-bold leading-tight">Success Mentorix</p>
            <p className="text-sm text-muted-foreground">Admissions CRM</p>
          </div>
        </div>
        {children}
      </div>
    </main>
  );
}
