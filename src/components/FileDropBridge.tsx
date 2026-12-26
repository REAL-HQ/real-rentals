import { useEffect } from "react";
import { toast } from "sonner";
import { hasFileDrag } from "./use-file-drop";

/** Phone Files/Photos pickers often leave File.type blank or as octet-stream. */
const EXT_BY_MIME: Record<string, string[]> = {
  "application/pdf": [".pdf"],
  "image/jpeg": [".jpg", ".jpeg"],
  "image/jpg": [".jpg", ".jpeg"],
  "image/png": [".png"],
  "image/webp": [".webp"],
  "image/heic": [".heic"],
  "image/heif": [".heif", ".heic"],
  "image/gif": [".gif"],
};
const IMAGE_EXT = /\.(jpe?g|png|webp|heic|heif|gif)$/;

function unnamedType(type: string): boolean {
  return !type || type === "application/octet-stream";
}

function nameMatchesAccept(acceptItem: string, name: string): boolean {
  if (acceptItem.startsWith(".")) return name.endsWith(acceptItem);
  if (acceptItem === "image/*") return IMAGE_EXT.test(name);
  const exts = EXT_BY_MIME[acceptItem];
  return !!exts && exts.some((ext) => name.endsWith(ext));
}

export function acceptsFile(accept: string, file: File): boolean {
  const list = (accept || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (!list.length) return true;
  const name = file.name.toLowerCase();
  const type = (file.type || "").toLowerCase();
  return list.some((a) => {
    if (a.startsWith(".")) return name.endsWith(a);
    if (!unnamedType(type)) {
      return a.endsWith("/*") ? type.startsWith(a.slice(0, -1)) : type === a;
    }
    // Fall back to the filename when the phone did not name a MIME type.
    return nameMatchesAccept(a, name);
  });
}

/** Outside-drop safety only. Explicit FileUploader/wizard surfaces own their
 * handlers. Inferring a destination from an ancestor's hidden input could bypass
 * loading/permission guards or attach a file to the wrong existing field. */
export function FileDropBridge() {
  useEffect(() => {
    const onOver = (event: DragEvent) => {
      if (!hasFileDrag(event) || event.defaultPrevented) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "none";
    };
    const onDrop = (event: DragEvent) => {
      if (!hasFileDrag(event) || event.defaultPrevented) return;
      event.preventDefault();
      toast.message("Drop Files Onto An Upload Area.");
    };
    document.addEventListener("dragover", onOver);
    document.addEventListener("drop", onDrop);
    return () => { document.removeEventListener("dragover", onOver); document.removeEventListener("drop", onDrop); };
  }, []);
  return null;
}
