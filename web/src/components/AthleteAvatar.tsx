import { useEffect, useState } from "react";

interface AthleteAvatarProps {
  name: string;
  color: string;
  size?: "xs" | "sm" | "md" | "lg";
  className?: string;
}

function slugifyName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

const AVATAR_MODULES = import.meta.glob<string>(
  "../assets/avatars/*.{webp,png,jpg,jpeg,avif,WEBP,PNG,JPG,JPEG,AVIF}",
  { eager: true, import: "default" },
);

const AVATAR_BY_SLUG = new Map<string, string>();
for (const [path, url] of Object.entries(AVATAR_MODULES)) {
  const filename = path.split("/").pop() ?? "";
  const stem = filename.replace(/\.[^.]+$/, "");
  const normalized = slugifyName(stem);
  if (normalized) {
    AVATAR_BY_SLUG.set(normalized, url);
  }
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

const SIZE_CLASSES: Record<NonNullable<AthleteAvatarProps["size"]>, string> = {
  xs: "h-[26px] w-[26px] text-[10px]",
  sm: "h-9 w-9 text-xs",
  md: "h-11 w-11 text-[13px]",
  lg: "h-16 w-16 text-lg",
};

export function getAthleteAvatarUrl(name: string): string | null {
  const slug = slugifyName(name);
  return slug ? (AVATAR_BY_SLUG.get(slug) ?? null) : null;
}

/**
 * Athlete profile photo loaded from `web/src/assets/avatars/<slug>.{webp,png,jpg,jpeg,avif}`
 * with automatic fallback to bold initials on the athlete's team color.
 */
export function AthleteAvatar({
  name,
  color,
  size = "sm",
  className = "",
}: AthleteAvatarProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const src = getAthleteAvatarUrl(name) ?? "";
  const dims = SIZE_CLASSES[size];

  useEffect(() => {
    setImgFailed(false);
  }, [src]);

  return (
    <span
      className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full font-bold text-white ring-1 ring-black/10 select-none dark:ring-white/15 ${dims} ${className}`}
      style={{ backgroundColor: color }}
      aria-hidden="true"
    >
      {src && !imgFailed ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          onError={() => setImgFailed(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        getInitials(name)
      )}
    </span>
  );
}
