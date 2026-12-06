import type { ImgHTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Shared car and document thumbnail.
 * 4:3, object-cover, rounded rectangle. Person avatars stay circular.
 */
export const THUMBNAIL_FRAME_CLASS =
  "relative aspect-[4/3] shrink-0 overflow-hidden rounded-lg bg-muted";
export const THUMBNAIL_IMAGE_CLASS = "absolute inset-0 h-full w-full object-cover";
/** A thumbnail that fills its grid cell. */
export const THUMBNAIL_TILE_CLASS = `${THUMBNAIL_FRAME_CLASS} w-full`;

const WIDTH = {
  xs: "w-12",
  sm: "w-16",
  md: "w-24",
  lg: "w-40",
  full: "w-full",
} as const;

export type ThumbnailSize = keyof typeof WIDTH;

export function Thumbnail({
  src,
  alt = "",
  size = "sm",
  className,
  imgClassName,
  children,
  ...rest
}: {
  src?: string | null;
  alt?: string;
  size?: ThumbnailSize;
  className?: string;
  imgClassName?: string;
  children?: ReactNode;
} & Omit<ImgHTMLAttributes<HTMLImageElement>, "src" | "alt" | "children" | "className">) {
  return (
    <span className={cn(THUMBNAIL_FRAME_CLASS, "inline-block", WIDTH[size], className)} data-thumbnail="">
      {src ? (
        <img src={src} alt={alt} className={cn(THUMBNAIL_IMAGE_CLASS, imgClassName)} {...rest} />
      ) : (
        children
      )}
    </span>
  );
}
