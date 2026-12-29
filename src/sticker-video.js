const ffmpeg = require('fluent-ffmpeg');
const ffmpegPath = require('./plataforma').ffmpegPath();
const fs = require('fs-extra');
const path = require('path');
const os = require('os');

ffmpeg.setFfmpegPath(ffmpegPath);

const MAX_ANIMATED_STICKER_BYTES = 1000 * 1024; // Si WhatsApp no lo anima, bájalo a 500 * 1024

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
    const upscale = '';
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

// Escalera de calidad, de mejor a peor. Los FPS NO cambian entre peldaños.
const ESCALERA = [
    [512, 50], [384, 45], [320, 40], [256, 35], [200, 30],
    [160, 25], [128, 20], [96, 15], [96, 0],
    [64, 0], [48, 0],
];

async function codificarStickerLargo(inputPath, tmpDir, duration) {
    // FPS fijos: solo se sacrifica resolución y calidad.
    for (const fps of [15]) {
        let bajo = 0;
        let alto = ESCALERA.length - 1;
        let mejor = null;
        // Búsqueda binaria: como mucho 4 codificaciones por cada FPS.
        while (bajo <= alto) {
            const medio = Math.floor((bajo + alto) / 2);
            const [size, quality] = ESCALERA[medio];
            const outputPath = path.join(tmpDir, `long-${fps}-${medio}.webp`);
            await guardarSalidaFfmpeg(inputPath, outputPath, [
                '-vcodec', 'libwebp_anim',
                '-vf', filtroStickerVideo(fps, size),
                '-loop', '0',
                '-an',
                '-t', duration.toFixed(3),
                '-compression_level', '3',
                '-q:v', String(quality),
            ], 'webp');
            const result = await fs.readFile(outputPath);
            await fs.remove(outputPath).catch(() => {});
            console.log(`[Sticker] ${fps}fps ${size}px q${quality}: ${Math.round(result.length / 1024)} KB`);
            if (result.length <= MAX_ANIMATED_STICKER_BYTES - 16 * 1024) {
                mejor = result;
                alto = medio - 1;
            } else {
                bajo = medio + 1;
            }
        }
        if (mejor) return mejor;
    }
    throw new Error('El video tiene demasiado movimiento para caber en el límite. Prueba con uno más corto.');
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
            `El sticker de ${duracion} segundos supera el límite de tamaño. Prueba con un video con menos movimiento.`,
        );
    } finally {
        await fs.remove(tmpDir).catch(() => {});
    }
}

module.exports = { videoAWebpAnimado, MAX_ANIMATED_STICKER_BYTES };
