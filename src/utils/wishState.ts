export type ThemeId = 'aurora' | 'hearth' | 'solstice';
export type CameraPresetId = 'vantage' | 'ridge' | 'skyward' | 'follow';

export interface WishData {
  to: string;
  from: string;
  msg: string;
  theme: ThemeId;
  cam: CameraPresetId;
  songUrl?: string;
  songTitle?: string;
  songArtist?: string;
}

export interface ThemePalette {
  id: ThemeId;
  label: string;
  bg: string;
  fog: string;
  skyTop: string;
  skyHorizon: string;
  auroraA: string;
  auroraB: string;
  moonColor: string;
  hemiSky: string;
  hemiGround: string;
  dirLight: string;
  accent: string;
  iceEmissive: string;
  swatch: string;
}

export const THEME_PALETTES: Record<ThemeId, ThemePalette> = {
  aurora: {
    id: 'aurora',
    label: 'Aurora',
    bg: '#071324',
    fog: '#0a1c36',
    skyTop: '#040b18',
    skyHorizon: '#143359',
    auroraA: '#7dd3fc',
    auroraB: '#2dd4bf',
    moonColor: '#e0f2fe',
    hemiSky: '#7dd3fc',
    hemiGround: '#0a1829',
    dirLight: '#bae6fd',
    accent: '#fbbf24',
    iceEmissive: '#0284c7',
    swatch: 'linear-gradient(135deg, #071324 0%, #7dd3fc 58%, #fbbf24 100%)',
  },
  hearth: {
    id: 'hearth',
    label: 'Hearth',
    bg: '#120d1d',
    fog: '#1d1329',
    skyTop: '#0a0714',
    skyHorizon: '#3b1d36',
    auroraA: '#fbbf24',
    auroraB: '#f43f5e',
    moonColor: '#fef3c7',
    hemiSky: '#fcd34d',
    hemiGround: '#1a0f21',
    dirLight: '#fde68a',
    accent: '#f59e0b',
    iceEmissive: '#b45309',
    swatch: 'linear-gradient(135deg, #120d1d 0%, #b91c1c 56%, #fbbf24 100%)',
  },
  solstice: {
    id: 'solstice',
    label: 'Solstice',
    bg: '#0a182b',
    fog: '#132a47',
    skyTop: '#071121',
    skyHorizon: '#2a4570',
    auroraA: '#a5b4fc',
    auroraB: '#e0f2fe',
    moonColor: '#f8fafc',
    hemiSky: '#c7d2fe',
    hemiGround: '#0f1d33',
    dirLight: '#e0e7ff',
    accent: '#fde68a',
    iceEmissive: '#4f46e5',
    swatch: 'linear-gradient(135deg, #0a182b 0%, #a5b4fc 58%, #f8fafc 100%)',
  },
};

export interface CameraPresetSpec {
  id: CameraPresetId;
  label: string;
  position: [number, number, number];
  target: [number, number, number];
}

export const CAMERA_PRESETS: Record<CameraPresetId, CameraPresetSpec> = {
  vantage: {
    id: 'vantage',
    label: 'Vantage',
    position: [13.5, 6.2, 22.5],
    target: [-0.8, 3.6, -1.5],
  },
  ridge: {
    id: 'ridge',
    label: 'Ridge',
    position: [-19.5, 8.8, 17.0],
    target: [0.5, 3.0, -2.0],
  },
  skyward: {
    id: 'skyward',
    label: 'Skyward',
    position: [4.2, 1.8, 15.8],
    target: [0.0, 6.8, -4.0],
  },
  follow: {
    id: 'follow',
    label: 'Sleigh',
    position: [0.0, 6.8, 11.5],
    target: [0.0, 5.4, 0.0],
  },
};

export const WISH_STARTERS: string[] = [
  'May quiet snow, warm light, and unhurried joy gather around your home this winter.',
  'Wishing you starlit evenings, full glasses, and a bright new year ahead.',
  'Across every mile of frost and night, sending warmth, peace, and holiday magic.',
  'Here is to slow mornings, glowing windows, and memories that last past the thaw.',
];

export const DEFAULT_WISH: WishData = {
  to: 'Everyone',
  from: 'The Solstice Team',
  msg: 'Wishing you a cozy winter season filled with wonder, warm lights, and moments worth sharing. Happy holidays from all of us.',
  theme: 'aurora',
  cam: 'vantage',
};

const MAX_NAME = 42;
const MAX_MSG = 190;

function sanitizeText(raw: string | null, fallback: string, maxLen: number): string {
  if (!raw) return fallback;
  const cleaned = raw.replace(/\s+/g, ' ').trim();
  if (!cleaned) return fallback;
  return cleaned.slice(0, maxLen);
}

function isThemeId(val: string | null): val is ThemeId {
  return val === 'aurora' || val === 'hearth' || val === 'solstice';
}

function isCameraPresetId(val: string | null): val is CameraPresetId {
  return val === 'vantage' || val === 'ridge' || val === 'skyward' || val === 'follow';
}

export function parseWishFromUrl(): WishData {
  if (typeof window === 'undefined') return { ...DEFAULT_WISH };

  const searchParams = new URLSearchParams(window.location.search);
  const hashRaw = window.location.hash.startsWith('#') ? window.location.hash.slice(1) : '';
  const hashParams = new URLSearchParams(hashRaw.includes('=') ? hashRaw : '');

  const get = (key: string) => searchParams.get(key) ?? hashParams.get(key);

  const themeRaw = get('theme');
  const camRaw = get('cam');

  const songUrlRaw = get('songUrl');
  const safeSongUrl =
    songUrlRaw && /^https:\/\//i.test(songUrlRaw.trim()) ? songUrlRaw.trim().slice(0, 400) : undefined;

  return {
    to: sanitizeText(get('to'), DEFAULT_WISH.to, MAX_NAME),
    from: sanitizeText(get('from'), DEFAULT_WISH.from, MAX_NAME),
    msg: sanitizeText(get('msg'), DEFAULT_WISH.msg, MAX_MSG),
    theme: isThemeId(themeRaw) ? themeRaw : DEFAULT_WISH.theme,
    cam: isCameraPresetId(camRaw) ? camRaw : DEFAULT_WISH.cam,
    songUrl: safeSongUrl,
    songTitle: safeSongUrl ? sanitizeText(get('songTitle'), 'Holiday Song', 64) : undefined,
    songArtist: safeSongUrl ? sanitizeText(get('songArtist'), '', 64) : undefined,
  };
}

export function buildWishUrl(wish: WishData): string {
  const params = new URLSearchParams();
  params.set('to', wish.to.trim() || DEFAULT_WISH.to);
  params.set('from', wish.from.trim() || DEFAULT_WISH.from);
  params.set('msg', wish.msg.trim() || DEFAULT_WISH.msg);
  params.set('theme', wish.theme);
  params.set('cam', wish.cam);
  if (wish.songUrl) {
    params.set('songUrl', wish.songUrl);
    if (wish.songTitle) params.set('songTitle', wish.songTitle);
    if (wish.songArtist) params.set('songArtist', wish.songArtist);
  }

  const base = `${window.location.origin}${window.location.pathname}`;
  return `${base}?${params.toString()}`;
}

export function syncWishToUrl(wish: WishData): void {
  if (typeof window === 'undefined') return;
  const nextUrl = buildWishUrl(wish);
  if (nextUrl !== window.location.href) {
    window.history.replaceState(null, '', nextUrl);
  }
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const test = current ? `${current} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && current) {
      lines.push(current);
      current = word;
    } else {
      current = test;
    }
  }
  if (current) lines.push(current);
  return lines;
}

export function exportGreetingCard(
  sourceCanvas: HTMLCanvasElement | null,
  wish: WishData
): boolean {
  const width = 1600;
  const height = 1000;
  const out = document.createElement('canvas');
  out.width = width;
  out.height = height;
  const ctx = out.getContext('2d');
  if (!ctx) return false;

  const palette = THEME_PALETTES[wish.theme];

  // Background fill
  const bgGrad = ctx.createLinearGradient(0, 0, 0, height);
  bgGrad.addColorStop(0, palette.skyTop);
  bgGrad.addColorStop(1, palette.bg);
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, width, height);

  // Draw live 3D or 2D scene canvas with cover-fit
  if (sourceCanvas && sourceCanvas.width > 0 && sourceCanvas.height > 0) {
    try {
      const srcRatio = sourceCanvas.width / sourceCanvas.height;
      const dstRatio = width / height;
      let sx = 0;
      let sy = 0;
      let sw = sourceCanvas.width;
      let sh = sourceCanvas.height;
      if (srcRatio > dstRatio) {
        sw = sourceCanvas.height * dstRatio;
        sx = (sourceCanvas.width - sw) / 2;
      } else {
        sh = sourceCanvas.width / dstRatio;
        sy = (sourceCanvas.height - sh) / 2;
      }
      ctx.drawImage(sourceCanvas, sx, sy, sw, sh, 0, 0, width, height);
    } catch {
      // Keep clean gradient fallback if canvas is tainted
    }
  }

  // Cinematic bottom-left vignette for legible greeting typography
  const vignette = ctx.createRadialGradient(
    width * 0.24,
    height * 0.86,
    60,
    width * 0.35,
    height * 0.72,
    width * 0.88
  );
  vignette.addColorStop(0, 'rgba(4, 11, 24, 0.78)');
  vignette.addColorStop(0.55, 'rgba(4, 11, 24, 0.36)');
  vignette.addColorStop(1, 'rgba(4, 11, 24, 0.14)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, width, height);

  // Subtle editorial border frame
  ctx.strokeStyle = 'rgba(248, 250, 252, 0.22)';
  ctx.lineWidth = 2;
  ctx.strokeRect(36, 36, width - 72, height - 72);

  // Top-left wordmark
  ctx.fillStyle = palette.accent;
  ctx.beginPath();
  ctx.arc(82, 86, 5, 0, Math.PI * 2);
  ctx.fill();

  ctx.font = '500 28px "Cormorant Garamond", Georgia, serif';
  ctx.fillStyle = '#f8fafc';
  ctx.fillText('Solstice', 100, 95);

  // Card text panel
  const padX = 82;
  const maxTextWidth = 640;

  ctx.font = '500 62px "Cormorant Garamond", Georgia, serif';
  ctx.fillStyle = '#f8fafc';
  const toText = `For ${wish.to.trim() || DEFAULT_WISH.to}`;
  const msgLines = wrapCanvasText(
    ctx,
    wish.msg.trim() || DEFAULT_WISH.msg,
    maxTextWidth
  );
  const lineH = 38;
  const blockHeight = 72 + msgLines.length * lineH + 54;
  const startY = height - 84 - blockHeight;

  ctx.fillText(toText, padX, startY + 46);

  ctx.font = '400 26px "Plus Jakarta Sans", -apple-system, sans-serif';
  ctx.fillStyle = 'rgba(248, 250, 252, 0.88)';
  msgLines.slice(0, 5).forEach((line, idx) => {
    ctx.fillText(line, padX, startY + 98 + idx * lineH);
  });

  // Divider + Sender
  const divY = startY + 112 + Math.min(msgLines.length, 5) * lineH;
  ctx.strokeStyle = 'rgba(248, 250, 252, 0.25)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(padX, divY);
  ctx.lineTo(padX + 260, divY);
  ctx.stroke();

  ctx.font = '500 22px "Plus Jakarta Sans", -apple-system, sans-serif';
  ctx.fillStyle = palette.accent;
  ctx.fillText(`With warmth, ${wish.from.trim() || DEFAULT_WISH.from}`, padX, divY + 38);

  // Download trigger
  const link = document.createElement('a');
  const safeRecipient = (wish.to || 'friend').toLowerCase().replace(/[^a-z0-9]+/g, '-');
  link.download = `solstice-wish-for-${safeRecipient}.png`;
  link.href = out.toDataURL('image/png');
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  return true;
}
