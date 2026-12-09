#!/usr/bin/env node
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { parseArgs } from 'node:util';
import { GoogleGenAI } from '@google/genai';
import sharp from 'sharp';

const DEFAULT_MODEL = 'gemini-nano-banana-3';
const REQUEST_TIMEOUT_MS = 300_000;
const MIME_BY_EXT = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};

const WORK_DIR = path.resolve('work');
const OUT_DIR = path.resolve('public/scenes/hospital');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function extractImageBuffer(interaction) {
  if (interaction?.output_image?.data) {
    return Buffer.from(interaction.output_image.data, 'base64');
  }
  for (const step of interaction?.steps || []) {
    if (step?.type !== 'model_output') continue;
    for (const block of step.content || []) {
      if (block?.type === 'image' && block?.data) {
        return Buffer.from(block.data, 'base64');
      }
    }
  }
  return null;
}

async function generateImage({ prompt, refPaths = [], imageSize = '2K', thinkingLevel = 'high', outPng }) {
  const model = process.env.GEMINI_IMAGE_MODEL || DEFAULT_MODEL;
  if (!process.env.GEMINI_API_KEY && !process.env.GOOGLE_API_KEY) {
    throw new Error('Missing GEMINI_API_KEY (or GOOGLE_API_KEY) in environment.');
  }

  const ai = new GoogleGenAI({ apiVersion: 'v1beta' });
  const input = [];
  for (const refPath of refPaths) {
    const mime_type = MIME_BY_EXT[path.extname(refPath).toLowerCase()] || 'image/png';
    input.push({
      type: 'image',
      mime_type,
      data: (await fsp.readFile(refPath)).toString('base64'),
    });
  }
  input.push({ type: 'text', text: prompt });

  const params = {
    model,
    input,
    generation_config: { thinking_level: thinkingLevel },
    response_format: {
      type: 'image',
      background: 'opaque',
      mime_type: 'image/png',
      aspect_ratio: '16:9',
      image_size: imageSize,
    },
  };

  const backoffMs = [0, 2000, 5000, 10000];
  let imageBytes = null;
  let emptyDiag = '';
  for (let attempt = 0; attempt < backoffMs.length; attempt++) {
    if (backoffMs[attempt] > 0) await sleep(backoffMs[attempt]);
    let interaction;
    try {
      interaction = await ai.interactions.create(params, {
        timeout_ms: REQUEST_TIMEOUT_MS,
        retries: { strategy: 'none' },
      });
    } catch (err) {
      const code = err?.statusCode ?? err?.status;
      const nonRetryable =
        err?.name === 'InvalidRequestError' ||
        err?.name === 'RequestAbortedError' ||
        (code >= 400 && code < 500 && code !== 408 && code !== 409 && code !== 429);
      if (nonRetryable || attempt === backoffMs.length - 1) throw err;
      console.warn(`[${model} attempt ${attempt + 1}] ${err.message}; retrying...`);
      continue;
    }
    imageBytes = extractImageBuffer(interaction);
    if (imageBytes) break;
    const text = String(interaction?.output_text || '').replace(/\s+/g, ' ').trim().slice(0, 160);
    emptyDiag = `id=${interaction?.id ?? 'unknown'}, status=${interaction?.status ?? 'unknown'}${text ? `, output_text="${text}"` : ''}`;
    console.warn(`[${model} attempt ${attempt + 1}] Empty image response (${emptyDiag})`);
  }

  if (!imageBytes) {
    throw new Error(`Model response contained no image payload (${emptyDiag}).`);
  }

  let meta = await sharp(imageBytes).metadata();
  if (imageSize === '4K' && (meta.width !== 3840 || meta.height !== 2160)) {
    imageBytes = await sharp(imageBytes)
      .resize(3840, 2160, { fit: 'fill', kernel: sharp.kernel.lanczos3 })
      .png()
      .toBuffer();
    meta = await sharp(imageBytes).metadata();
  }

  await fsp.mkdir(path.dirname(path.resolve(outPng)), { recursive: true });
  await fsp.writeFile(outPng, imageBytes);
  console.log(`Saved ${outPng} (${meta.width}x${meta.height}, ${(imageBytes.length / 1024).toFixed(0)} KB)`);
  return outPng;
}

async function exportJpeg4K(srcPng, outJpg) {
  await fsp.mkdir(path.dirname(path.resolve(outJpg)), { recursive: true });
  await sharp(srcPng)
    .removeAlpha()
    .resize(3840, 2160, { fit: 'fill', kernel: sharp.kernel.lanczos3 })
    .jpeg({ quality: 92, mozjpeg: true })
    .toFile(outJpg);
  const st = await fsp.stat(outJpg);
  console.log(`Exported 4K JPEG -> ${outJpg} (${(st.size / 1024).toFixed(0)} KB)`);
}

const SLOTS = {
  color: {
    ref: path.join(WORK_DIR, 'ref_corridor.jpg'),
    workPng: path.join(WORK_DIR, 'color_4k.png'),
    outPath: path.join(OUT_DIR, 'color.jpg'),
    imageSize: '4K',
    thinkingLevel: 'medium',
    prompt:
      'Faithfully recreate and upscale this exact abandoned hospital corridor photograph to ultra-sharp 4K photorealistic detail while keeping the exact same camera viewpoint, perspective, framing, broken windows on the left with moonbeam light shafts, peeling plaster walls, ceiling pipes, old wheelchair in the front-left, overturned rusty gurney in the center-back, fallen metal stool in front-right, wet puddles with reflections on the tiled floor, and right-side doorways with the hanging Chinese/English sign reading "手術室 / OPERATING ROOM" and "病房 / WARDS". Crisp photographic grain, zero added objects, exact spatial match.',
    post: async (pngPath, outPath) => exportJpeg4K(pngPath, outPath),
  },
  depth: {
    ref: path.join(WORK_DIR, 'color_4k.png'),
    workPng: path.join(OUT_DIR, 'depth.png'),
    outPath: path.join(OUT_DIR, 'depth.png'),
    imageSize: '2K',
    thinkingLevel: 'high',
    prompt:
      '[TASK: MONOCULAR_METRIC_DEPTH] Produce a pixel-aligned metric depth map registered 1:1 to this image, using strictly this continuous rainbow color gradient in meters (do not use any other colormap): black at 0m, dark red at 0.38m, red at 0.80m, orange at 1.28m, yellow at 1.83m, yellow-green at 2.47m, green at 3.23m, aquamarine at 4.14m, cyan at 5.28m, sky blue at 6.73m, blue at 8.71m, violet at 11.6m, magenta at 16.5m, pink at 27.4m, pale pink at 50m, and white at infinity. Calibrate foreground ground distance to camera geometry (corridor floor starting around ~1.5-2m yellow/yellow-green at the bottom border and receding smoothly down the long hospital hallway to ~15-30m magenta/pink at the dark far end). Pass depth straight through the broken glass windows on the left to show the distant trees and night sky outside (pale pink to white), while keeping the window frames and remaining jagged glass shards at wall depth. Sharp silhouettes on the wheelchair, fallen stool, overturned gurney, doorways, and ceiling pipes, with smooth planar gradients and zero textures, original colors, or shadows.',
  },
  normals: {
    ref: path.join(WORK_DIR, 'color_4k.png'),
    workPng: path.join(OUT_DIR, 'normals.png'),
    outPath: path.join(OUT_DIR, 'normals.png'),
    imageSize: '2K',
    thinkingLevel: 'high',
    prompt:
      '[TASK: SURFACE_NORMAL_ESTIMATION] Generate a camera-space 3D surface normal map aligned 1:1 with every pixel of this image (+x right, +y up, +z toward viewer; R = (1 - nx)/2 * 255, G = (1 + ny)/2 * 255, B = (1 + nz)/2 * 255): camera-facing (+Z) is light blue (128, 128, 255), left-facing (-X) is pinkish red (255, 128, 128), right-facing (+X) is teal (0, 128, 128), upward-facing (+Y) is light green (128, 255, 128), downward-facing (-Y) is purple (128, 0, 128), tilted up+camera is pale cyan (128, 218, 218), tilted down+camera is indigo-violet (128, 37, 218), tilted left+camera is orchid pink (218, 128, 218), and tilted right+camera is medium blue (37, 128, 218). Preserve flat corridor walls (left wall right-facing teal, right wall left-facing pinkish red, floor upward light green, ceiling downward purple), smooth curved wheelchair/pipes, and sharp orientation boundaries while stripping away all lighting, shadows, and textures.',
  },
  segments: {
    ref: path.join(WORK_DIR, 'color_4k.png'),
    workPng: path.join(OUT_DIR, 'segments.png'),
    outPath: path.join(OUT_DIR, 'segments.png'),
    imageSize: '2K',
    thinkingLevel: 'medium',
    prompt:
      '[TASK: INSTANCE_SEGMENTATION] Generate a pixel-aligned flat solid-color instance segmentation map registered 1:1 to this image on a pure black RGB(0, 0, 0) background. Segment each distinct foreground and midground movable hospital object in its own vivid distinct flat solid RGB color: the rusted wheelchair in the front-left, the fallen metal stool in the front-right, the overturned metal hospital gurney/bed in the middle corridor, the radiators beneath the left windows, and the hanging corridor room sign on the right wall. All walls, floor, ceiling, windows, doors, debris papers, and background must remain pure black RGB(0, 0, 0). Zero lighting, zero shading, zero anti-aliased gradients.',
  },
  background: {
    ref: path.join(WORK_DIR, 'color_4k.png'),
    workPng: path.join(WORK_DIR, 'background_4k.png'),
    outPath: path.join(OUT_DIR, 'background.jpg'),
    imageSize: '4K',
    thinkingLevel: 'high',
    prompt:
      'Edit this exact photograph to completely remove all movable foreground and midground obstacles from the hospital corridor: remove the wheelchair in the front-left, remove the fallen metal stool in the front-right, and remove the overturned hospital gurney/bed in the center corridor, along with their cast shadows. Seamlessly inpaint the revealed tiled floor, puddles, moonlight reflections, baseboards, and peeling lower walls behind them. Keep the camera angle, perspective, walls, broken windows, moonbeam rays, ceiling pipes, doorways, room sign, and overall lighting 100% pixel-identical everywhere else.',
    post: async (pngPath, outPath) => exportJpeg4K(pngPath, outPath),
  },
  bgdepth: {
    ref: path.join(WORK_DIR, 'background_4k.png'),
    workPng: path.join(OUT_DIR, 'bgdepth.png'),
    outPath: path.join(OUT_DIR, 'bgdepth.png'),
    imageSize: '2K',
    thinkingLevel: 'high',
    prompt:
      '[TASK: MONOCULAR_METRIC_DEPTH] Produce a pixel-aligned metric depth map registered 1:1 to this empty corridor image, using strictly this continuous rainbow color gradient in meters (do not use any other colormap): black at 0m, dark red at 0.38m, red at 0.80m, orange at 1.28m, yellow at 1.83m, yellow-green at 2.47m, green at 3.23m, aquamarine at 4.14m, cyan at 5.28m, sky blue at 6.73m, blue at 8.71m, violet at 11.6m, magenta at 16.5m, pink at 27.4m, pale pink at 50m, and white at infinity. Calibrate foreground ground distance to camera geometry (empty corridor floor starting around ~1.5-2m yellow/yellow-green at the bottom border and receding smoothly down the long hospital hallway to ~15-30m magenta/pink at the dark far end). Pass depth straight through the broken glass windows on the left to show the distant trees and night sky outside (pale pink to white), while keeping the window frames and remaining jagged glass shards at wall depth. Smooth planar gradients on the empty floor, walls, doorways, and ceiling pipes, with zero textures, original colors, or shadows.',
  },
};

const ORDER = ['color', 'depth', 'normals', 'segments', 'background', 'bgdepth'];

async function main() {
  const { values } = parseArgs({
    options: {
      only: { type: 'string' },
      force: { type: 'boolean', default: false },
    },
  });

  const targets = values.only ? values.only.split(',').map((s) => s.trim()) : ORDER;
  for (const name of targets) {
    const spec = SLOTS[name];
    if (!spec) throw new Error(`Unknown slot "${name}". Valid: ${ORDER.join(', ')}`);
    if (!fs.existsSync(spec.ref)) {
      throw new Error(`Missing reference input for "${name}": ${spec.ref}`);
    }
    if (!values.force && fs.existsSync(spec.outPath) && fs.existsSync(spec.workPng)) {
      console.log(`Skipping "${name}" (already exists; pass --force to regenerate).`);
      continue;
    }
    console.log(`\n=== Generating ${name} (${spec.imageSize}, thinking=${spec.thinkingLevel}) ===`);
    await generateImage({
      prompt: spec.prompt,
      refPaths: [spec.ref],
      imageSize: spec.imageSize,
      thinkingLevel: spec.thinkingLevel,
      outPng: spec.workPng,
    });
    if (spec.post) {
      await spec.post(spec.workPng, spec.outPath);
    }
  }
}

main().catch((err) => {
  console.error('Error:', err.message);
  if (err?.cause) console.error(err.cause);
  process.exit(1);
});
