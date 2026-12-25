/**
 * Public CORS-friendly Christmas music preview client via iTunes Search API.
 * Includes global carols plus Hindi, Bhojpuri, Tamil, Malayalam, Telugu,
 * Punjabi, Konkani/Goan, and Bengali Indian Christmas song categories.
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

const REGIONAL_KEYWORDS = /hindi|bhojpuri|tamil|malayalam|telugu|punjabi|bengali|konkani|goan|yeshu|masih|bada din|mubarak|indian|desi/i;

export async function searchChristmasSongs(query = 'christmas carol'): Promise<HolidayTrack[]> {
  const cleanQuery = query.trim() || 'christmas carol';
  const cacheKey = cleanQuery.toLowerCase();
  if (SEARCH_CACHE.has(cacheKey)) {
    return SEARCH_CACHE.get(cacheKey)!;
  }

  const countryParam = REGIONAL_KEYWORDS.test(cleanQuery) ? '&country=IN' : '';
  const endpoint = `https://itunes.apple.com/search?term=${encodeURIComponent(
    cleanQuery
  )}&media=music&entity=song&limit=14${countryParam}`;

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

    // Broaden fallback automatically for ultra-niche regional terms (e.g. Bhojpuri)
    if (tracks.length === 0 && REGIONAL_KEYWORDS.test(cleanQuery) && !cleanQuery.includes('yeshu')) {
      return searchChristmasSongs(
        `${cleanQuery.split(' ')[0]} yeshu geet`
      );
    }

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
  { label: 'Hindi', query: 'hindi christmas song yeshu' },
  { label: 'Bhojpuri', query: 'bhojpuri christmas song' },
  { label: 'Tamil', query: 'tamil christmas song' },
  { label: 'Malayalam', query: 'malayalam christmas carol' },
  { label: 'Telugu', query: 'telugu christmas song' },
  { label: 'Punjabi', query: 'punjabi christmas song' },
  { label: 'Goan', query: 'konkani goan christmas song' },
  { label: 'Bengali', query: 'bengali christmas song' },
  { label: 'Jazz', query: 'christmas jazz instrumental' },
];
