// Native file and folder pickers. Inside the Electron app we use its own
// dialogs; in browser mode the local backend opens a Windows dialog, because
// web pages are never given real file paths.

type ElectronBridge = {
  selectFolder?: () => Promise<string | null>;
  selectImage?: () => Promise<string | null>;
  getPathForFile?: (file: File) => string;
};

const bridge = (): ElectronBridge | undefined =>
  (window as unknown as { electronAPI?: ElectronBridge }).electronAPI;

async function pickViaBackend(kind: 'folder' | 'image'): Promise<string | null> {
  const res = await fetch(`${window.location.origin}/api/system/pick?kind=${kind}`, { method: 'POST' });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(body?.detail || 'Could not open the file dialog');
  }
  const data = (await res.json()) as { path: string | null };
  return data.path;
}

export async function pickFolder(): Promise<string | null> {
  const api = bridge();
  if (api?.selectFolder) return api.selectFolder();
  return pickViaBackend('folder');
}

export async function pickImage(): Promise<string | null> {
  const api = bridge();
  if (api?.selectImage) return api.selectImage();
  return pickViaBackend('image');
}

/** Real path of a dropped file or folder, or '' when the browser hides it. */
export function droppedPath(file: File): string {
  const api = bridge();
  if (api?.getPathForFile) return api.getPathForFile(file);
  return '';
}
