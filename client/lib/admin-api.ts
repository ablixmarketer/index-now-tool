const apiBase = import.meta.env.VITE_API_BASE_URL?.trim().replace(/\/$/, "") || "";

type AdminResponse<T> = { success: true; data: T; message?: string };

export async function adminRequest<T>(path: string, options: RequestInit = {}): Promise<AdminResponse<T>> {
  const response = await fetch(`${apiBase}${path}`, {
    ...options,
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json",
      ...options.headers,
    },
  });
  let payload: any;
  try {
    payload = await response.json();
  } catch {
    throw new Error("The server returned an unreadable response.");
  }
  if (!response.ok || payload?.success !== true) {
    throw new Error(payload?.error?.message || `Request failed with HTTP ${response.status}.`);
  }
  return payload as AdminResponse<T>;
}

export type PageResult<T> = { items: T[]; page: number; limit: number; total: number; totalPages: number };
