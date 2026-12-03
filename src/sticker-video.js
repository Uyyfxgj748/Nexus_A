const sharp = require('sharp');
const ffmpeg = require('fluent-ffmpeg');
const ffmpegPath = require('@ffmpeg-installer/ffmpeg').path;
const fs = require('fs-extra');
const path = require('path');
const os = require('os');

ffmpeg.setFfmpegPath(ffmpegPath);

const MAX_ANIMATED_STICKER_BYTES = 500 * 1024;
const MAX_LONG_STICKER_FRAMES = 250;
const LONG_STICKER_FPS = [15, 12, 10, 8, 7, 6, 5, 4, 3];
const LONG_STICKER_WORKING_SIZES = [512, 384, 256, 128];
const LONG_STICKER_QUALITIES = [35, 15, 0];

function obtenerDuracionVideo(inputPath) {
    return new Promise((resolve, reject) => {
        ffmpeg.ffprobe(inputPath, (err, metadata) => {
            if (err) return reject(new Error(`No pude leer la duración del video: ${err.message}`));
            const videoStream = metadata?.streams?.find(stream => stream.codec_type === 'video');
            const duration = [videoStream?.duration, metadata?.format?.duration]
                .map(Number)
                .find(value => Number.isFinite(value) && value > 0);
            if (!duration) return reject(new Error('El video no contiene una duración válida.'));
            resolve(duration);
        });
    });
}

function filtroStickerVideo(fps, workingSize) {
    const upscale = workingSize === 512 ? '' : ',scale=512:512:flags=bicubic';
    return `fps=${fps},scale=${workingSize}:${workingSize}:force_original_aspect_ratio=increase,` +
        `crop=${workingSize}:${workingSize}${upscale}`;
}

function guardarSalidaFfmpeg(inputPath, outputPath, outputOptions, format) {
    return new Promise((resolve, reject) => {
        ffmpeg(inputPath)
            .outputOptions(outputOptions)
            .toFormat(format)
            .on('end', resolve)
            .on('error', reject)
            .save(outputPath);
    });
}

function ventanasDeMuestra(duration) {
    const windowLength = Math.min(1, duration / 3);
    const starts = duration <= 3
        ? [0]
        : [0, (duration - windowLength) / 2, duration - windowLength];
    const uniqueStarts = [...new Set(starts.map(start => Number(start.toFixed(3))))];
    return uniqueStarts.map(start => ({
        start,
        end: Math.min(duration, start + windowLength),
    }));
}

async function medirCostePorFotograma(samplePath, tmpDir) {
    const costs = new Map();
    const profiles = [];
    for (const workingSize of LONG_STICKER_WORKING_SIZES) {
        for (const quality of LONG_STICKER_QUALITIES) {
            profiles.push({ workingSize, quality });
        }
    }

    let nextProfile = 0;
    const errors = [];
    const concurrency = Math.min(3, Math.max(1, os.availableParallelism?.() || 2));
    const workers = Array.from({ length: Math.min(concurrency, profiles.length) }, async () => {
        while (nextProfile < profiles.length) {
            const profileIndex = nextProfile++;
            const { workingSize, quality } = profiles[profileIndex];
            const outputPath = path.join(tmpDir, `profile-${profileIndex}.webp`);
            try {
                await guardarSalidaFfmpeg(samplePath, outputPath, [
                    '-vcodec', 'libwebp',
                    '-vf', filtroStickerVideo(15, workingSize),
                    '-loop', '0',
                    '-preset', 'default',
                    '-an',
                    '-vsync', '0',
                    '-q:v', String(quality),
                ], 'webp');

                const sampleBuffer = await fs.readFile(outputPath);
                const metadata = await sharp(sampleBuffer, { animated: true }).metadata();
                const frameCount = Number(metadata.pages) || 0;
                if (!frameCount) throw new Error('No pude analizar los fotogramas de prueba del video.');
                costs.set(`${workingSize}:${quality}`, sampleBuffer.length / frameCount);
            } catch (err) {
                errors.push(err);
                return;
            } finally {
                await fs.remove(outputPath).catch(() => {});
            }
        }
    });

    await Promise.all(workers);
    if (errors.length) throw errors[0];
    return costs;
}

async function planificarStickerLargo(inputPath, tmpDir, duration) {
    const samplePath = path.join(tmpDir, 'video-sample.mkv');
    const windows = ventanasDeMuestra(duration);
    const selection = windows
        .map(({ start, end }) => `between(t\\,${start.toFixed(3)}\\,${end.toFixed(3)})`)
        .join('+');
    const sampleFilter = `fps=15,select='${selection}',setpts=N/(15*TB),` +
        'scale=512:512:force_original_aspect_ratio=increase,crop=512:512';

    await guardarSalidaFfmpeg(inputPath, samplePath, [
        '-vf', sampleFilter,
        '-an',
        '-vsync', '0',
        '-vcodec', 'ffv1',
        '-t', duration.toFixed(3),
    ], 'matroska');

    const costs = await medirCostePorFotograma(samplePath, tmpDir);
    const fpsOptions = LONG_STICKER_FPS.filter(fps => fps * duration <= MAX_LONG_STICKER_FRAMES);
    if (!fpsOptions.length) {
        fpsOptions.push(Math.max(1, Math.floor(MAX_LONG_STICKER_FRAMES / duration)));
    }

    const targetBytes = MAX_ANIMATED_STICKER_BYTES * 0.95;
    const candidates = [];
    for (const fps of fpsOptions) {
        for (const workingSize of LONG_STICKER_WORKING_SIZES) {
            for (const quality of LONG_STICKER_QUALITIES) {
                const bytesPerFrame = costs.get(`${workingSize}:${quality}`);
                if (!Number.isFinite(bytesPerFrame)) continue;
                const predictedBytes = Math.ceil(bytesPerFrame * fps * duration);
                if (predictedBytes <= targetBytes) {
                    candidates.push({ fps, workingSize, quality, predictedBytes });
                }
            }
        }
    }

    candidates.sort((a, b) =>
        b.fps - a.fps ||
        b.workingSize - a.workingSize ||
        b.quality - a.quality
    );

    if (!candidates.length) {
        const fps = fpsOptions[fpsOptions.length - 1];
        return [{ fps, workingSize: 128, quality: 0, predictedBytes: targetBytes }];
    }

    const attempts = [candidates[0]];
    for (const ratio of [0.8, 0.65]) {
        const safer = candidates.find(candidate =>
            candidate.predictedBytes <= MAX_ANIMATED_STICKER_BYTES * ratio &&
            !attempts.some(attempt =>
                attempt.fps === candidate.fps &&
                attempt.workingSize === candidate.workingSize &&
                attempt.quality === candidate.quality
            )
        );
        if (safer) attempts.push(safer);
    }
    if (attempts.length < 3) {
        const fallback = candidates[candidates.length - 1];
        if (!attempts.some(attempt =>
            attempt.fps === fallback.fps &&
            attempt.workingSize === fallback.workingSize &&
            attempt.quality === fallback.quality
        )) attempts.push(fallback);
    }

    return attempts.slice(0, 3);
}

async function codificarStickerLargo(inputPath, tmpDir, duration) {
    const attempts = await planificarStickerLargo(inputPath, tmpDir, duration);
    const acceptedBytes = MAX_ANIMATED_STICKER_BYTES - 8 * 1024;

    for (let i = 0; i < attempts.length; i++) {
        const { fps, workingSize, quality } = attempts[i];
        const outputPath = path.join(tmpDir, `long-sticker-${i}.webp`);
        await guardarSalidaFfmpeg(inputPath, outputPath, [
            '-vcodec', 'libwebp',
            '-vf', filtroStickerVideo(fps, workingSize),
            '-loop', '0',
            '-preset', 'default',
            '-an',
            '-vsync', '0',
            '-t', duration.toFixed(3),
            '-q:v', String(quality),
        ], 'webp');

        const result = await fs.readFile(outputPath);
        if (result.length <= acceptedBytes) return result;
    }

    throw new Error(
        'No pude comprimir el sticker largo a menos de 500 KB. Prueba con un video más corto o con menos movimiento.',
    );
}

async function videoAWebpAnimado(inputBuffer, extension = 'mp4', maxDurationSeconds = 5) {
    const duracionSolicitada = Math.max(1, Math.min(40, Number(maxDurationSeconds) || 5));
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'nexus-sticker-video-'));
    const inputPath = path.join(tmpDir, `input.${extension}`);

    try {
        await fs.writeFile(inputPath, inputBuffer);

        let duracion = duracionSolicitada;
        if (duracionSolicitada > 10) {
            const duracionFuente = await obtenerDuracionVideo(inputPath);
            duracion = Math.min(duracionSolicitada, duracionFuente);
        }

        if (duracion > 10) {
            return await codificarStickerLargo(inputPath, tmpDir, duracion);
        }

        const intentos = duracion > 5
            ? [
                { fps: 15, quality: 35, workingSize: 512 },
                { fps: 12, quality: 15, workingSize: 448 },
                { fps: 10, quality: 12, workingSize: 384 },
            ]
            : [{ fps: 15, quality: null, workingSize: 512 }];

        for (let i = 0; i < intentos.length; i++) {
            const { fps, quality, workingSize } = intentos[i];
            const outputPath = path.join(tmpDir, `output-${i}.webp`);
            const outputOptions = [
                '-vcodec', 'libwebp',
                '-vf', filtroStickerVideo(fps, workingSize),
                '-loop', '0',
                '-preset', 'default',
                '-an',
                '-vsync', '0',
                '-t', duracion.toFixed(3),
            ];
            if (quality !== null) outputOptions.push('-q:v', String(quality));

            await guardarSalidaFfmpeg(inputPath, outputPath, outputOptions, 'webp');

            const result = await fs.readFile(outputPath);
            if (duracion <= 5 || result.length <= MAX_ANIMATED_STICKER_BYTES) return result;
        }

        throw new Error(
            `El sticker de ${duracion} segundos supera el límite de 500 KB. Prueba con un video con menos movimiento.`,
        );
    } finally {
        await fs.remove(tmpDir).catch(() => {});
    }
}

module.exports = { videoAWebpAnimado, MAX_ANIMATED_STICKER_BYTES };
