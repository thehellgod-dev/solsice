/**
 * Public CORS-friendly Christmas music preview client via iTunes Search API.
 * Zero backend required — returns 30-second AAC/M4A preview streams.
 */

export interface HolidayTrack {
  id: string;
  title: string;
  artist: string;
  previewUrl: string;
  artworkUrl?: string;
}

interface ItunesResult {
  trackId: number;
  trackName?: string;
  artistName?: string;
  previewUrl?: string;
  artworkUrl60?: string;
}

const SEARCH_CACHE = new Map<string, HolidayTrack[]>();

export async function searchChristmasSongs(query = 'christmas carol'): Promise<HolidayTrack[]> {
  const cleanQuery = query.trim() || 'christmas carol';
  const cacheKey = cleanQuery.toLowerCase();
  if (SEARCH_CACHE.has(cacheKey)) {
    return SEARCH_CACHE.get(cacheKey)!;
  }

  const endpoint = `https://itunes.apple.com/search?term=${encodeURIComponent(
    cleanQuery
  )}&media=music&entity=song&limit=12`;

  try {
    const res = await fetch(endpoint);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as { results?: ItunesResult[] };
    const tracks: HolidayTrack[] = (data.results ?? [])
      .filter((r): r is ItunesResult & { previewUrl: string } => Boolean(r.previewUrl))
      .map((r) => ({
        id: String(r.trackId),
        title: r.trackName?.trim() || 'Holiday Melody',
        artist: r.artistName?.trim() || 'Various Artists',
        previewUrl: r.previewUrl,
        artworkUrl: r.artworkUrl60,
      }));

    if (tracks.length > 0) {
      SEARCH_CACHE.set(cacheKey, tracks);
    }
    return tracks;
  } catch {
    return [];
  }
}

export const SONG_PRESET_QUERIES: { label: string; query: string }[] = [
  { label: 'Carols', query: 'christmas carol' },
  { label: 'Classic', query: 'classic christmas song' },
  { label: 'Jazz', query: 'christmas jazz instrumental' },
  { label: 'Choir', query: 'silent night choir' },
];
