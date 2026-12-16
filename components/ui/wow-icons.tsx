"use client";

import * as React from "react";
import Image from "next/image";
import { cn } from "@/lib/utils";
import { getWowClassColor } from "@/lib/wow/class-colors";
import {
  getForeverClassById,
  getForeverClassByName,
  getForeverSpecForClass,
} from "@/lib/wow/forever-catalog";

function buildMonogram(label: string | null | undefined, fallback = "?"): string {
  const cleaned = label?.trim();
  if (!cleaned) return fallback;
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return `${words[0]![0] ?? ""}${words[1]![0] ?? ""}`.toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
}

interface IconFrameProps {
  src: string | null;
  alt: string;
  monogram: string;
  accentColor: string;
  size: number;
  className?: string;
}

function VerifiedWowIconFrame({
  src,
  alt,
  monogram,
  accentColor,
  size,
  className,
}: IconFrameProps) {
  const [failedSrc, setFailedSrc] = React.useState<string | null>(null);
  const showImage = Boolean(src) && failedSrc !== src;

  return (
    <span
      title={alt}
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-md bg-[#121217] align-middle ring-1",
        className,
      )}
      style={{
        width: size,
        height: size,
        borderColor: accentColor,
        boxShadow: `inset 0 0 0 1px ${accentColor}`,
      }}
    >
      {showImage && src ? (
        <Image
          src={src}
          alt={alt}
          width={size}
          height={size}
          sizes={`${size}px`}
          className="h-full w-full object-cover"
          onError={() => setFailedSrc(src)}
        />
      ) : (
        <span
          aria-label={alt}
          className="select-none font-bold leading-none tracking-tight"
          style={{
            color: accentColor,
            fontSize: Math.max(8, Math.round(size * 0.44)),
          }}
        >
          {monogram}
        </span>
      )}
    </span>
  );
}

export function WowClassIcon({
  classId,
  className: wowClassName,
  size = 18,
  uiClassName,
}: {
  classId?: number | null;
  className?: string | null;
  size?: number;
  uiClassName?: string;
}) {
  const entry =
    (typeof classId === "number" ? getForeverClassById(classId) : undefined) ??
    getForeverClassByName(wowClassName);
  const label = entry?.name ?? wowClassName?.trim() ?? "Class";
  const color = getWowClassColor(label);

  return (
    <VerifiedWowIconFrame
      src={entry?.iconUrl ?? null}
      alt={label}
      monogram={buildMonogram(label, "CL")}
      accentColor={color}
      size={size}
      className={uiClassName}
    />
  );
}

export function WowSpecIcon({
  specId,
  classId,
  className: wowClassName,
  specName,
  size = 16,
  uiClassName,
}: {
  specId?: number | null;
  classId?: number | null;
  className?: string | null;
  specName?: string | null;
  size?: number;
  uiClassName?: string;
}) {
  const entry = getForeverSpecForClass(
    classId ?? wowClassName,
    specName,
    specId,
  );
  const resolvedClass = entry?.className ?? wowClassName?.trim() ?? "";
  const label = entry
    ? `${entry.name} ${entry.className}`
    : specName?.trim() || "Specialization";
  const color = getWowClassColor(resolvedClass);

  return (
    <VerifiedWowIconFrame
      src={entry?.iconUrl ?? null}
      alt={label}
      monogram={buildMonogram(entry?.name ?? specName, "SP")}
      accentColor={color}
      size={size}
      className={uiClassName}
    />
  );
}
