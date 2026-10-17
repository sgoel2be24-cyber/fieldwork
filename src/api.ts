import { getConnection } from './storage';
import { cloudToken } from './cloud';
import { assertBackendUrl } from './policy';
export async function api<T>(path: string, body?: unknown): Promise<T> {
  const c = await getConnection();
  const origin = assertBackendUrl(c.apiUrl);
  const token = (await cloudToken()) || c.appToken;
  const response = await fetch(origin + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(55000),
  });
  const json = await response.json();
  if (!response.ok) throw new Error(json.error || `Backend request failed (${response.status}).`);
  return json;
}
