"use client";

import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

const AXIS = { fontSize: 11, fill: "var(--muted-foreground)" };
const tip = {
  contentStyle: {
    background: "var(--popover)",
    border: "1px solid var(--border)",
    borderRadius: 10,
    color: "var(--popover-foreground)",
    boxShadow: "var(--shadow-pop)",
    fontSize: 12,
  },
  cursor: { stroke: "var(--border)", fill: "var(--accent)" },
};

/** This period against the one before (dashed). */
export function AreaCompare({ data }: { data: { day: string; n: number; prev: number }[] }) {
  return (
    <div className="h-64 w-full">
      <ResponsiveContainer>
        <AreaChart data={data} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
          <defs>
            <linearGradient id="ac1" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor="var(--chart-1)" stopOpacity={0.28} />
              <stop offset="1" stopColor="var(--chart-1)" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 3" />
          <XAxis dataKey="day" tick={AXIS} tickLine={false} axisLine={false} interval="preserveStartEnd" minTickGap={24} />
          <YAxis tick={AXIS} tickLine={false} axisLine={false} allowDecimals={false} />
          <Tooltip {...tip} formatter={(v, k) => [v, k === "n" ? "This period" : "Previous period"]} />
          <Area isAnimationActive={false} type="monotone" dataKey="prev" stroke="var(--muted-foreground)" strokeDasharray="4 4" strokeWidth={1.5} fill="none" dot={false} />
          <Area isAnimationActive={false} type="monotone" dataKey="n" stroke="var(--chart-1)" strokeWidth={2} fill="url(#ac1)" dot={false} activeDot={{ r: 4 }} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export function Donut({ data, total, label }: { data: { name: string; n: number; color: string }[]; total: number; label: string }) {
  return (
    <div className="relative h-44 w-44 shrink-0">
      <ResponsiveContainer>
        <PieChart>
          <Tooltip {...tip} formatter={(v, k) => [v, k]} />
          <Pie isAnimationActive={false} data={data} dataKey="n" nameKey="name" innerRadius="68%" outerRadius="100%" paddingAngle={2} stroke="none">
            {data.map((d) => (
              <Cell key={d.name} fill={d.color} />
            ))}
          </Pie>
        </PieChart>
      </ResponsiveContainer>
      <div className="pointer-events-none absolute inset-0 grid place-items-center text-center">
        <div>
          <p className="font-display text-2xl font-bold tabular">{total}</p>
          <p className="text-xs text-muted-foreground">{label}</p>
        </div>
      </div>
    </div>
  );
}

/** Horizontal bars, kept for simple breakdowns. */
export function HBars({ data, label = "Leads" }: { data: { name: string; n: number }[]; label?: string }) {
  const h = Math.max(160, data.length * 34 + 20);
  return (
    <div className="w-full" style={{ height: h }}>
      <ResponsiveContainer>
        <BarChart data={data} layout="vertical" margin={{ top: 0, right: 24, left: 8, bottom: 0 }}>
          <XAxis type="number" hide allowDecimals={false} />
          <YAxis type="category" dataKey="name" tick={AXIS} tickLine={false} axisLine={false} width={150} />
          <Tooltip {...tip} formatter={(v) => [v, label]} />
          <Bar isAnimationActive={false} dataKey="n" fill="var(--chart-1)" radius={[0, 6, 6, 0]} maxBarSize={18} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
