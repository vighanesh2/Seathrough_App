/**
 * GET a URL and return the body as text. Throws NewsProviderError with the HTTP
 * status on a non-2xx answer so the pipeline can report what went wrong.
 */
import { NewsProviderError } from "@/lib/news/types";

export async function fetchBody(url: string, init: { signal: AbortSignal }): Promise<string> {
  const response = await fetch(url, {
    method: "GET",
    // Some feeds refuse the default fetch user agent.
    headers: { "User-Agent": "SeeThrough-News/1.0 (+https://seethrough.app)" },
    signal: init.signal,
    cache: "no-store",
  });
  const text = await response.text();
  if (!response.ok) {
    throw new NewsProviderError(`http ${response.status}`, response.status);
  }
  return text;
}
