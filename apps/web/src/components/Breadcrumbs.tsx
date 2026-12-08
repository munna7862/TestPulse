"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronRight, Home } from "lucide-react";

export function Breadcrumbs() {
  const pathname = usePathname();
  const segments = pathname.split("/").filter(Boolean);

  if (segments.length === 0) return null;
  const isRunDetail = segments.length === 6 && segments[0] === "o" && segments[2] === "p" && segments[4] === "runs";
  const crumbs = isRunDetail
    ? [
        { path: "/runs", title: "Test Runs" },
        { path: pathname, title: `Run #${segments[5]}` },
      ]
    : segments.map((segment, index) => ({
        path: `/${segments.slice(0, index + 1).join("/")}`,
        title: segment.replace(/-/g, " "),
      }));

  return (
    <nav aria-label="Breadcrumb" className="flex items-center space-x-1.5 text-xs text-muted-foreground">
      <Link href="/runs" className="flex items-center gap-1 hover:text-foreground transition-colors">
        <Home className="h-3.5 w-3.5" />
        <span className="sr-only">Home</span>
      </Link>
      {crumbs.map(({ path, title }, index) => {
        const isLast = index === crumbs.length - 1;

        return (
          <React.Fragment key={path}>
            <ChevronRight className="h-3.5 w-3.5 opacity-50 shrink-0" aria-hidden="true" />
            {isLast ? (
              <span className="font-medium text-foreground capitalize" aria-current="page">
                {title}
              </span>
            ) : (
              <Link href={path} className="hover:text-foreground capitalize transition-colors">
                {title}
              </Link>
            )}
          </React.Fragment>
        );
      })}
    </nav>
  );
}
