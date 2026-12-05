// The public list of a YouTube channel: its latest 15 videos with their views and likes. No login, no key, and YouTube renews it about every 15 minutes.
import type { FeedItem } from '../logic/logic.ts';

const text = (s = '') => s.replace(/&(?:#(\d+)|#x([\da-f]+)|(amp|lt|gt|quot|apos));/gi, (_, d, h, n) => n ? { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'' }[n.toLowerCase() as 'amp'] : String.fromCodePoint(d ? Number(d) : parseInt(h, 16))).trim();
const part = (xml: string, re: RegExp) => re.exec(xml)?.[1];

/** Throws if it isn't a channel's list, so a web page or half an answer never replaces good numbers. */
export function parseFeed(xml: string): { name: string; videos: FeedItem[] } {
  if (!/<feed[\s>]/.test(xml) || !/<\/feed>\s*$/.test(xml)) throw new Error('YouTube sent something that isn\'t a list of videos.');
  const [head, ...entries] = xml.split('<entry>');
  return { name: text(part(head, /<title>([^<]*)<\/title>/)), videos: entries.map(e => {
    const v = { videoId: part(e, /<yt:videoId>([\w-]{11})<\/yt:videoId>/) ?? '', title: text(part(e, /<title>([^<]*)<\/title>/)), short: /<link[^>]*\/shorts\//.test(e), publishedAt: Date.parse(part(e, /<published>([^<]*)<\/published>/) ?? ''), views: Number(part(e, /<media:statistics views="(\d+)"/) ?? 0), likes: Number(part(e, /<media:starRating count="(\d+)"/) ?? NaN) };
    if (!v.videoId || Number.isNaN(v.publishedAt)) throw new Error('YouTube changed how it lists videos.'); return { ...v, likes: Number.isNaN(v.likes) ? null : v.likes };
  }) };
}
/** One channel's list, or why it couldn't be read. */
export async function readFeed(ref: string): Promise<{ ref: string; name?: string; videos?: FeedItem[]; error?: string }> {
  let r: Response; try { r = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${ref}`, { signal: AbortSignal.timeout(15000) }); } catch { return { ref, error: 'YouTube couldn\'t be reached.' }; }
  if (!r.ok) return { ref, error: r.status === 404 ? 'YouTube has no list for this channel right now.' : `YouTube didn't answer properly (${r.status}).` };
  try { return { ref, ...parseFeed(await r.text()) }; } catch (e) { return { ref, error: (e as Error).name === 'Error' ? (e as Error).message : 'YouTube couldn\'t be reached.' }; }
}
