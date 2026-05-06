import fs from 'fs/promises';
import path from 'path';
import crypto from 'crypto';
import os from 'os';
import exifr from 'exifr';
import sharp from 'sharp';
import logUpdate from 'log-update';
import { Worker, isMainThread, parentPort } from 'worker_threads';
import { BUILTIN_REVERSE_GEOCODE } from '../dist/reverse-geocode.js';

// 读取配置
const configPath = new URL('./settings.json', import.meta.url);
const config = JSON.parse(await fs.readFile(configPath, 'utf-8'));

const SOURCE_DIR = path.resolve(config.sourceDir);
const OUTPUT_DIR = path.resolve(config.outputDir);
const THUMBS_DIR = path.join(OUTPUT_DIR, 'thumbs');
const DATA_FILE = path.join(OUTPUT_DIR, 'data.json');
const CPU_COUNT = typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length;

// 支持的图片格式
const SUPPORTED_EXTS = new Set(['.jpg', '.jpeg', '.png', '.heic', '.heif', '.avif']);

function getDistance(lat1, lon1, lat2, lon2) {
    if (lat1 == null || lon1 == null || lat2 == null || lon2 == null) return 0;
    const earthRadiusKm = 6371;
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = Math.sin(dLat / 2) * Math.sin(dLat / 2)
        + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180)
        * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return earthRadiusKm * c;
}

function isCoordinateInBounds(lat, lon, bounds) {
    return lat >= bounds.minLat
        && lat <= bounds.maxLat
        && lon >= bounds.minLon
        && lon <= bounds.maxLon;
}

function matchRadiusFallback(lat, lon, items) {
    let bestMatch = null;

    items.forEach((item) => {
        const distanceKm = getDistance(lat, lon, item.lat, item.lon);
        if (distanceKm > item.radiusKm) return;

        const priority = Number.isFinite(Number(item.priority)) ? Number(item.priority) : 0;
        const radiusKm = Number(item.radiusKm) || 0;
        const coverageRatio = radiusKm > 0 ? distanceKm / radiusKm : Number.POSITIVE_INFINITY;

        if (
            !bestMatch
            || priority > bestMatch.priority
            || (priority === bestMatch.priority && coverageRatio < bestMatch.coverageRatio)
            || (priority === bestMatch.priority && coverageRatio === bestMatch.coverageRatio && distanceKm < bestMatch.distanceKm)
        ) {
            bestMatch = {
                name: item.name,
                province: item.province || '',
                distanceKm,
                coverageRatio,
                priority,
            };
        }
    });

    return bestMatch;
}

function getBuiltinReverseGeocodeFallback(lat, lon) {
    if (lat == null || lon == null) {
        return { city: '', province: '', matchedBy: 'none' };
    }

    const candidateProvinces = BUILTIN_REVERSE_GEOCODE.filter((item) => isCoordinateInBounds(lat, lon, item));
    if (candidateProvinces.length === 0) {
        return { city: '', province: '', matchedBy: 'none' };
    }

    const cityCandidates = candidateProvinces.flatMap((item) => (
        Array.isArray(item.cities)
            ? item.cities.map(city => ({ ...city, provinceName: item.name || '' }))
            : []
    ));
    const cityMatch = matchRadiusFallback(lat, lon, cityCandidates);
    if (cityMatch) {
        return {
            city: cityMatch.name,
            province: cityMatch.provinceName || '',
            matchedBy: 'city-radius',
        };
    }

    return {
        city: candidateProvinces[0].name || '',
        province: candidateProvinces[0].name || '',
        matchedBy: 'province-bounds',
    };
}

async function ensureDirs() {
    await fs.mkdir(THUMBS_DIR, { recursive: true });
}

// 递归遍历目录获取所有文件
async function walkDir(dir) {
    let results = [];
    try {
        const list = await fs.readdir(dir, { withFileTypes: true });
        for (const file of list) {
            const fullPath = path.join(dir, file.name);
            if (file.isDirectory()) {
                results = results.concat(await walkDir(fullPath));
            } else {
                const ext = path.extname(file.name).toLowerCase();
                if (SUPPORTED_EXTS.has(ext)) {
                    results.push(fullPath);
                }
            }
        }
    } catch (err) {
        console.error(`无法读取目录 ${dir}:`, err.message);
    }
    return results;
}

function formatTime(seconds) {
    if (!isFinite(seconds) || seconds < 0) return '--:--';
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function getWorkerCount(total) {
    return Math.max(1, Math.min(total, CPU_COUNT));
}

function pickPhotoExif(exifData) {
    if (!exifData) return null;
    return {
        make: exifData.Make || '',
        model: exifData.Model || '',
        lensModel: exifData.LensModel || exifData.LensInfo || '',
        gpsAltitude: exifData.GPSAltitude ?? exifData.gpsAltitude ?? exifData.altitude ?? null,
        focalLength: exifData.FocalLength ?? null,
        focalLengthIn35mm: exifData.FocalLengthIn35mmFormat ?? null,
        fNumber: exifData.FNumber ?? null,
        exposureTime: exifData.ExposureTime ?? null,
        iso: exifData.ISO ?? exifData.ISOSpeedRatings ?? null,
        exposureCompensation: exifData.ExposureCompensation ?? exifData.ExposureBiasValue ?? null,
        software: exifData.Software || '',
        mimeType: exifData.MIMEType || '',
    };
}

function getMimeTypeFromPath(file) {
    const ext = path.extname(file).toLowerCase();
    if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
    if (ext === '.png') return 'image/png';
    if (ext === '.webp') return 'image/webp';
    if (ext === '.heic') return 'image/heic';
    return '';
}

async function readImageMetadata(imageInput) {
    const image = sharp(imageInput, { failOn: 'none' });
    const metadata = await image.metadata();
    return {
        metadata,
        image,
    };
}

async function getImagePipeline(file) {
    try {
        return await readImageMetadata(file);
    } catch (error) {
        const ext = path.extname(file).toLowerCase();
        if (ext !== '.jpg' && ext !== '.jpeg') {
            throw error;
        }

        const repairedBuffer = await sharp(file, { failOn: 'none' })
            .jpeg({ quality: 100 })
            .toBuffer();

        return readImageMetadata(repairedBuffer);
    }
}

async function processFile(file) {
    const exifData = await exifr.parse(file, { gps: true, tiff: true, exif: true });
    const stat = await fs.stat(file);

    let timestamp = 0;
    if (exifData && (exifData.DateTimeOriginal || exifData.CreateDate)) {
        const date = exifData.DateTimeOriginal || exifData.CreateDate;
        timestamp = Math.floor(new Date(date).getTime() / 1000);
    } else {
        timestamp = Math.floor(stat.mtimeMs / 1000);
    }

    let lat = null, lon = null;
    if (exifData && exifData.latitude != null && exifData.longitude != null) {
        lat = exifData.latitude;
        lon = exifData.longitude;
    }

    const fallbackLocation = getBuiltinReverseGeocodeFallback(lat, lon);

    const id = crypto.createHash('md5').update(file).digest('hex').substring(0, 16);
    const thumbFilename = `${id}.webp`;
    const thumbPath = path.join(THUMBS_DIR, thumbFilename);

    const { image, metadata } = await getImagePipeline(file);

    await image
        .rotate()  // 根据 EXIF 方向自动旋转，使缩略图方向正确
        .resize(400, 400, { fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 80 })
        .toFile(thumbPath);

    // EXIF orientation 5-8 表示 90° 旋转，需交换宽高以匹配显示尺寸
    let finalWidth = metadata.width;
    let finalHeight = metadata.height;
    if (metadata.orientation && metadata.orientation >= 5) {
        finalWidth = metadata.height;
        finalHeight = metadata.width;
    }

    const relativeRawPath = path.relative(OUTPUT_DIR, file).replace(/\\/g, '/');

    return {
        id,
        timestamp,
        lat,
        lon,
        city: fallbackLocation.city,
        province: fallbackLocation.province,
        sizeBytes: stat.size,
        width: finalWidth,
        height: finalHeight,
        thumb: `./thumbs/${thumbFilename}`,
        raw: relativeRawPath,
        exif: {
            ...pickPhotoExif(exifData),
            mimeType: exifData?.MIMEType || getMimeTypeFromPath(file),
        },
    };
}

async function runWorkerPool(files, onProgress) {
    const workerCount = getWorkerCount(files.length);
    const results = new Array(files.length);
    let nextIndex = 0;
    let completed = 0;

    await Promise.all(Array.from({ length: workerCount }, () => new Promise((resolve, reject) => {
        const worker = new Worker(new URL(import.meta.url), { type: 'module' });
        let stopping = false;

        const stopWorker = () => {
            if (!stopping) {
                stopping = true;
                worker.postMessage({ type: 'stop' });
            }
        };

        const assignNext = () => {
            if (nextIndex >= files.length) {
                stopWorker();
                return;
            }

            const index = nextIndex++;
            worker.postMessage({ type: 'process', index, file: files[index] });
        };

        worker.on('message', (message) => {
            if (message.type !== 'result') {
                return;
            }

            results[message.index] = message.result;
            completed++;
            onProgress(completed, files[message.index]);
            assignNext();
        });

        worker.on('error', reject);
        worker.on('exit', (code) => {
            if (code !== 0 && !stopping) {
                reject(new Error(`Worker exited with code ${code}`));
                return;
            }
            resolve();
        });

        assignNext();
    })));

    return results;
}

function startWorker() {
    sharp.concurrency(1);

    parentPort.on('message', async (message) => {
        if (message.type === 'stop') {
            parentPort.close();
            return;
        }

        if (message.type !== 'process') {
            return;
        }

        try {
            const item = await processFile(message.file);
            parentPort.postMessage({
                type: 'result',
                index: message.index,
                result: { ok: true, item }
            });
        } catch (err) {
            parentPort.postMessage({
                type: 'result',
                index: message.index,
                result: { ok: false, error: err.message, file: message.file }
            });
        }
    });
}

async function main() {
    await ensureDirs();
    const allFiles = await walkDir(SOURCE_DIR);
    const total = allFiles.length;

    if (total === 0) {
        console.log('没有找到图片。');
        return;
    }

    const data = [];
    const failedFiles = [];
    let successCount = 0;
    let failedCount = 0;
    const startTime = Date.now();

    const results = await runWorkerPool(allFiles, (done, file) => {
        const elapsed = (Date.now() - startTime) / 1000;
        const speed = elapsed > 0 ? done / elapsed : 0;
        const eta = speed > 0 ? (total - done) / speed : 0;
        logUpdate(`${(done / total * 100).toFixed(1)}% [${done}/${total}] ${speed.toFixed(1)} 张/s 剩余 ${formatTime(eta)} ${path.basename(file)}`);
    });

    for (const result of results) {
        if (result && result.ok) {
            data.push(result.item);
            successCount++;
        } else {
            failedCount++;
            if (result?.file) {
                failedFiles.push(result.file);
            }
        }
    }

    logUpdate.done();
    await fs.writeFile(DATA_FILE, JSON.stringify(data, null, 2), 'utf-8');
    console.log(`处理完成！成功 ${successCount} 张，失败 ${failedCount} 张，共计 ${data.length} 张。`);
    if (failedFiles.length > 0) {
        console.log('前20个失败文件：');
        failedFiles.slice(0, 20).forEach((file, index) => {
            console.log(`${index + 1}. ${path.basename(file)}`);
        });
    }
}

if (isMainThread) {
    main().catch(console.error);
} else {
    startWorker();
}