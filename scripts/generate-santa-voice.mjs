/**
 * Generates a realistic Santa voice clip ("Ho! Ho! Ho! Merry Christmas!")
 * using Google AI Studio's Gemini TTS API and saves it to public/audio/santa-hohoho.wav.
 *
 * Usage (PowerShell):
 *   $env:GEMINI_API_KEY = "YOUR_GOOGLE_AI_STUDIO_KEY"
 *   node scripts/generate-santa-voice.mjs
 */

import fs from 'node:fs';
import path from 'node:path';

const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
if (!apiKey) {
  console.error(
    'Missing GEMINI_API_KEY. Get one at https://aistudio.google.com/apikey and run:\n' +
      '  $env:GEMINI_API_KEY="YOUR_KEY"\n' +
      '  node scripts/generate-santa-voice.mjs'
  );
  process.exit(1);
}

const MODEL = 'gemini-2.5-flash-preview-tts';
const ENDPOINT = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${encodeURIComponent(
  apiKey
)}`;

const PROMPT =
  'Speak warmly and joyfully as a classic jolly deep-voiced Santa Claus flying overhead on Christmas Eve, with a hearty resonant laugh: "Ho! Ho! Ho! Merry Christmas, everyone!"';

function pcmToWavBuffer(pcmBuffer, sampleRate = 24000, numChannels = 1, bitsPerSample = 16) {
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const dataSize = pcmBuffer.length;
  const header = Buffer.alloc(44);

  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); // PCM chunk size
  header.writeUInt16LE(1, 20); // PCM format
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(dataSize, 40);

  return Buffer.concat([header, pcmBuffer]);
}

async function main() {
  console.log(`Generating Santa voice via Google AI Studio (${MODEL})...`);

  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: PROMPT }] }],
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              // Deep warm resonant voice ideal for Santa
              voiceName: 'Charon',
            },
          },
        },
      },
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Gemini TTS failed (${res.status}): ${errText}`);
  }

  const json = await res.json();
  const inlineData = json?.candidates?.[0]?.content?.parts?.[0]?.inlineData;
  if (!inlineData?.data) {
    throw new Error('No audio inlineData returned by Gemini TTS response.');
  }

  const pcmBuf = Buffer.from(inlineData.data, 'base64');
  const mimeType = inlineData.mimeType || '';
  const isWavAlready = mimeType.includes('wav');
  const outBuf = isWavAlready ? pcmBuf : pcmToWavBuffer(pcmBuf, 24000, 1, 16);

  const outDir = path.resolve(process.cwd(), 'public', 'audio');
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, 'santa-hohoho.wav');
  fs.writeFileSync(outPath, outBuf);

  console.log(`Saved Santa voice clip to ${outPath} (${(outBuf.length / 1024).toFixed(1)} KB).`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
