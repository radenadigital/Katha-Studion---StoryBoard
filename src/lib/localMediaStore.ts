export type LocalMediaKind = "image" | "video" | "audio";

export interface LocalMediaEntry {
  url: string;
  file: File;
  kind: LocalMediaKind;
  name: string;
  sizeBytes: number;
}

export interface ProjectLocalMedia {
  sceneVisuals: Record<string, LocalMediaEntry>;
  sceneAudios: Record<string, LocalMediaEntry>;
  bgm: LocalMediaEntry | null;
  bgmVolume: number;
}

export function createEmptyProjectLocalMedia(): ProjectLocalMedia {
  return {
    sceneVisuals: {},
    sceneAudios: {},
    bgm: null,
    bgmVolume: 0.28,
  };
}

export function createLocalMediaEntry(
  file: File,
  kind: LocalMediaKind
): LocalMediaEntry {
  return {
    url: URL.createObjectURL(file),
    file,
    kind,
    name: file.name,
    sizeBytes: file.size,
  };
}

export function revokeMediaEntry(entry: LocalMediaEntry | null | undefined): void {
  if (!entry) return;
  try {
    URL.revokeObjectURL(entry.url);
  } catch {
    // Ignore revoke errors
  }
}

export function revokeProjectLocalMedia(media: ProjectLocalMedia | undefined): void {
  if (!media) return;
  Object.values(media.sceneVisuals).forEach(revokeMediaEntry);
  Object.values(media.sceneAudios).forEach(revokeMediaEntry);
  revokeMediaEntry(media.bgm);
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
