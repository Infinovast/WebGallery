// local-processor.js - 本地文件夹扫描和浏览器端图片处理模块

const SUPPORTED_EXTS = new Set(['.jpg', '.jpeg', '.png', '.heic', '.heif', '.avif']);
const THUMB_MAX_SIZE = 400;

// 动态加载 exifr 库
let exifrLib = null;
async function loadExifr() {
    if (!exifrLib) {
        const mod = await import('https://unpkg.com/exifr@7.1.3/dist/full.esm.mjs');
        exifrLib = mod.default || mod;
    }
    return exifrLib;
}

/**
 * 递归扫描目录，返回所有支持的图片文件条目
 */
export async function scanDirectory(dirHandle, basePath = '') {
    const results = [];
    for await (const [name, handle] of dirHandle.entries()) {
        const currentPath = basePath ? `${basePath}/${name}` : name;
        if (handle.kind === 'directory') {
            if (name === 'thumbs' || name.startsWith('.')) continue;
            results.push(...await scanDirectory(handle, currentPath));
        } else if (handle.kind === 'file') {
            const dotIdx = name.lastIndexOf('.');
            const ext = dotIdx >= 0 ? name.slice(dotIdx).toLowerCase() : '';
            if (SUPPORTED_EXTS.has(ext)) {
                const file = await handle.getFile();
                results.push({
                    fileHandle: handle,
                    path: currentPath,
                    name,
                    lastModified: file.lastModified,
                });
            }
        }
    }
    return results;
}

export async function getFileEntry(dirHandle, relativePath) {
    if (!relativePath || typeof relativePath !== 'string') return null;

    const normalizedPath = relativePath.replace(/^\.\/?/, '').replace(/\\/g, '/');
    const parts = normalizedPath.split('/').filter(Boolean);
    if (parts.length === 0) return null;

    try {
        let current = dirHandle;
        for (let i = 0; i < parts.length - 1; i++) {
            current = await current.getDirectoryHandle(parts[i]);
        }

        const name = parts[parts.length - 1];
        const fileHandle = await current.getFileHandle(name);
        const file = await fileHandle.getFile();
        return {
            fileHandle,
            path: normalizedPath,
            name,
            lastModified: file.lastModified,
        };
    } catch {
        return null;
    }
}

/**
 * 检查目录是否包含预构建的 data.json 和 thumbs/
 */
export async function checkPrebuilt(dirHandle) {
    let hasDataJson = false;
    for await (const [name, handle] of dirHandle.entries()) {
        if (handle.kind === 'file' && name === 'data.json') hasDataJson = true;
        if (hasDataJson) break;
    }
    return hasDataJson;
}

export async function ensureCacheStructure(dirHandle) {
    await dirHandle.getDirectoryHandle('thumbs', { create: true });
}

function isPlainObject(value) {
    return value != null && typeof value === 'object' && !Array.isArray(value);
}

export function isValidAppConfig(config) {
    if (!isPlainObject(config)) return false;
    if ('journey' in config && !isPlainObject(config.journey) && config.journey != null) {
        return false;
    }
    return true;
}

export async function listExistingThumbs(dirHandle) {
    const thumbMap = new Map();
    let thumbsDirHandle;
    try {
        thumbsDirHandle = await dirHandle.getDirectoryHandle('thumbs');
    } catch {
        return thumbMap;
    }

    for await (const [name, handle] of thumbsDirHandle.entries()) {
        if (handle.kind !== 'file') continue;
        const match = name.match(/^([0-9a-f]{16})\.webp$/i);
        if (!match) continue;
        thumbMap.set(match[1].toLowerCase(), `./thumbs/${name}`);
    }

    return thumbMap;
}

/**
 * 从预构建目录加载 data.json，并为 thumb 和 raw 创建 blob URL
 */
export async function loadPrebuiltData(dirHandle) {
    const dataFile = await (await dirHandle.getFileHandle('data.json')).getFile();
    const payload = JSON.parse(await dataFile.text());
    const photos = Array.isArray(payload) ? payload : (Array.isArray(payload?.photos) ? payload.photos : []);
    let thumbsDirHandle;
    try {
        thumbsDirHandle = await dirHandle.getDirectoryHandle('thumbs');
    } catch {
        thumbsDirHandle = null;
    }

    for (const photo of photos) {
        if (photo.thumb && thumbsDirHandle) {
            try {
                const thumbName = photo.thumb.split('/').pop();
                const thumbFile = await (await thumbsDirHandle.getFileHandle(thumbName)).getFile();
                photo.thumb = URL.createObjectURL(thumbFile);
            } catch { /* 保持原始路径 */ }
        }
        // 将 raw 相对路径解析为 blob URL
        if (photo.raw && !photo.raw.startsWith('blob:')) {
            try {
                const rawFile = await resolveFile(dirHandle, photo.raw);
                if (rawFile) {
                    photo.raw = URL.createObjectURL(rawFile);
                }
            } catch { /* 保持原始路径 */ }
        }
    }
    return photos;
}

/**
 * 通过相对路径在 dirHandle 中查找文件
 */
async function resolveFile(dirHandle, relativePath) {
    const parts = relativePath.replace(/^\.\/?/, '').split('/');
    let current = dirHandle;
    for (let i = 0; i < parts.length - 1; i++) {
        current = await current.getDirectoryHandle(parts[i]);
    }
    const fileHandle = await current.getFileHandle(parts[parts.length - 1]);
    return fileHandle.getFile();
}

/**
 * 处理单张图片：提取 EXIF + 生成缩略图
 */
export async function processImage(fileEntry, options = {}) {
    const includeThumb = options.includeThumb !== false;
    const file = await fileEntry.fileHandle.getFile();
    const result = {
        processed: true,
        timestamp: Math.floor(file.lastModified / 1000),
        lat: null,
        lon: null,
        sizeBytes: file.size,
        width: null,
        height: null,
        thumb: null,
        thumbBlob: null,
        raw: URL.createObjectURL(file),
        exif: null,
    };

    // 提取 EXIF 元数据
    try {
        const exifr = await loadExifr();
        const exif = await exifr.parse(file, { gps: true, tiff: true, exif: true });
        if (exif) {
            if (exif.DateTimeOriginal || exif.CreateDate) {
                const ts = Math.floor(new Date(exif.DateTimeOriginal || exif.CreateDate).getTime() / 1000);
                if (!isNaN(ts) && ts > 0) result.timestamp = ts;
            }
            if (exif.latitude != null && exif.longitude != null) {
                result.lat = exif.latitude;
                result.lon = exif.longitude;
            }
            result.exif = {
                make: exif.Make || '',
                model: exif.Model || '',
                lensModel: exif.LensModel || exif.LensInfo || '',
                gpsAltitude: exif.GPSAltitude ?? exif.gpsAltitude ?? exif.altitude ?? null,
                focalLength: exif.FocalLength ?? null,
                focalLengthIn35mm: exif.FocalLengthIn35mmFormat ?? null,
                fNumber: exif.FNumber ?? null,
                exposureTime: exif.ExposureTime ?? null,
                iso: exif.ISO ?? exif.ISOSpeedRatings ?? null,
                exposureCompensation: exif.ExposureCompensation ?? exif.ExposureBiasValue ?? null,
                software: exif.Software || '',
                mimeType: file.type || '',
            };
        }
    } catch { /* EXIF 提取失败，使用默认值 */ }

    if (!includeThumb) {
        return result;
    }

    // 生成缩略图
    try {
        const bitmap = await createImageBitmap(file);
        result.width = bitmap.width;
        result.height = bitmap.height;

        let tw, th;
        if (bitmap.width > bitmap.height) {
            tw = Math.min(THUMB_MAX_SIZE, bitmap.width);
            th = Math.round(tw * bitmap.height / bitmap.width);
        } else {
            th = Math.min(THUMB_MAX_SIZE, bitmap.height);
            tw = Math.round(th * bitmap.width / bitmap.height);
        }

        let blob;
        if (typeof OffscreenCanvas !== 'undefined') {
            const canvas = new OffscreenCanvas(tw, th);
            canvas.getContext('2d').drawImage(bitmap, 0, 0, tw, th);
            blob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.8 });
        } else {
            const canvas = document.createElement('canvas');
            canvas.width = tw;
            canvas.height = th;
            canvas.getContext('2d').drawImage(bitmap, 0, 0, tw, th);
            blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', 0.8));
        }
        bitmap.close();
        result.thumbBlob = blob;
        result.thumb = URL.createObjectURL(blob);
    } catch {
        // 缩略图生成失败，使用原图 URL
        result.thumb = result.raw;
    }

    return result;
}

/**
 * 懒加载处理器 - 使用 IntersectionObserver 实现可视区域按需处理
 */
export class LazyProcessor {
    constructor(options = {}) {
        this.onProcessed = options.onProcessed || (() => { });
        this.onProgress = options.onProgress || (() => { });
        this.onMetadata = options.onMetadata || (() => { });
        this.shouldSkipThumb = options.shouldSkipThumb || (() => false);
        this.queue = new Map();
        this.processing = new Set();
        this.maxConcurrent = options.maxConcurrent || 4;
        this.activeCount = 0;
        this.metadataQueue = [];
        this.thumbQueue = [];
        this.phase = 'metadata';
        this.totalProcessed = 0;
        this.totalMetadata = 0;
        this.metadataDone = new Set();
        this.phaseSwitchScheduled = false;

        this.observer = new IntersectionObserver((entries) => {
            for (const entry of entries) {
                if (entry.isIntersecting) {
                    const data = this.queue.get(entry.target);
                    if (data && !this.processing.has(data.index) && this.phase === 'thumb') {
                        this.thumbQueue.push({ element: entry.target, ...data });
                    }
                }
            }
            this._drain();
        }, {
            root: options.root || null,
            rootMargin: '600px 0px',
        });
    }

    observe(element, index, fileEntry) {
        this.queue.set(element, { index, fileEntry });
        this.metadataQueue.push({ element, index, fileEntry });
        this.observer.observe(element);
        this._drain();
    }

    _drain() {
        const currentQueue = this.phase === 'metadata' ? this.metadataQueue : this.thumbQueue;

        while (this.activeCount < this.maxConcurrent && currentQueue.length > 0) {
            const item = currentQueue.shift();
            if (this.processing.has(item.index)) continue;
            if (this.phase === 'metadata') {
                this._processMetadata(item);
            } else {
                this._processThumb(item);
            }
        }

        if (
            this.phase === 'metadata'
            && this.activeCount === 0
            && this.metadataQueue.length === 0
            && !this.phaseSwitchScheduled
            && this.metadataDone.size > 0
        ) {
            this.phaseSwitchScheduled = true;
            queueMicrotask(() => {
                this.phase = 'thumb';
                this.phaseSwitchScheduled = false;
                this._drain();
            });
        }
    }

    async _processMetadata(item) {
        this.processing.add(item.index);
        this.activeCount++;
        this.observer.unobserve(item.element);

        try {
            const metadataResult = await processImage(item.fileEntry, { includeThumb: false });
            this.totalMetadata++;
            this.metadataDone.add(item.index);
            this.onMetadata(item.index, metadataResult);
            this.onProgress({
                phase: 'metadata',
                completed: this.totalMetadata,
                total: this.queue.size,
                thumbsCompleted: this.totalProcessed,
            });

            if (!this.shouldSkipThumb(item.index, metadataResult)) {
                this.thumbQueue.push(item);
            }
        } catch (e) {
            console.error('元数据处理失败:', item.fileEntry.path, e);
            this.totalMetadata++;
            this.metadataDone.add(item.index);
            this.onProgress({
                phase: 'metadata',
                completed: this.totalMetadata,
                total: this.queue.size,
                thumbsCompleted: this.totalProcessed,
            });
        } finally {
            this.processing.delete(item.index);
            this.activeCount--;
            this._drain();
        }
    }

    async _processThumb(item) {
        this.processing.add(item.index);
        this.activeCount++;
        this.queue.delete(item.element);

        try {
            const result = await processImage(item.fileEntry, { includeThumb: true });
            this.totalProcessed++;
            this.onProcessed(item.index, result);
            this.onProgress({
                phase: 'thumb',
                completed: this.totalProcessed,
                total: this.thumbQueue.length + this.activeCount + this.totalProcessed,
                metadataCompleted: this.totalMetadata,
            });
        } catch (e) {
            console.error('缩略图处理失败:', item.fileEntry.path, e);
            this.totalProcessed++;
            this.onProgress({
                phase: 'thumb',
                completed: this.totalProcessed,
                total: this.thumbQueue.length + this.activeCount + this.totalProcessed,
                metadataCompleted: this.totalMetadata,
            });
        } finally {
            this.processing.delete(item.index);
            this.activeCount--;
            this._drain();
        }
    }

    destroy() {
        this.observer.disconnect();
        this.queue.clear();
        this.processing.clear();
        this.metadataQueue = [];
        this.thumbQueue = [];
    }
}

function normalizePhotoExif(exif) {
    if (!exif || typeof exif !== 'object') return null;
    const normalized = {
        make: exif.make || '',
        model: exif.model || '',
        lensModel: exif.lensModel || '',
        gpsAltitude: exif.gpsAltitude ?? exif.altitude ?? exif.GPSAltitude ?? null,
        focalLength: exif.focalLength ?? null,
        focalLengthIn35mm: exif.focalLengthIn35mm ?? null,
        fNumber: exif.fNumber ?? null,
        exposureTime: exif.exposureTime ?? null,
        iso: exif.iso ?? null,
        exposureCompensation: exif.exposureCompensation ?? null,
        software: exif.software || '',
        mimeType: exif.mimeType || '',
    };

    return Object.values(normalized).some(value => value !== '' && value != null)
        ? normalized
        : null;
}

async function createPhotoEntry(photo, fallbackId) {
    const id = await ensurePhotoFeatureId(photo, fallbackId);
    return {
        id,
        timestamp: photo.timestamp,
        lat: photo.lat,
        lon: photo.lon,
        city: typeof photo.city === 'string' ? photo.city : '',
        width: photo.width,
        height: photo.height,
        sizeBytes: photo.sizeBytes ?? null,
        thumb: photo._savedThumbPath || '',
        raw: photo._fileEntry ? photo._fileEntry.path : (photo.id || ''),
        exif: normalizePhotoExif(photo.exif),
    };
}

async function createDataEntries(photos) {
    return Promise.all(photos.map(async (photo, index) => {
        const entry = await createPhotoEntry(photo, `photo_${index}`);
        return {
            _id: entry.id,
            _thumbFilename: `${entry.id}.webp`,
            _hasBlob: !!(photo._processed && photo._thumbBlob),
            photo,
            entry,
        };
    }));
}

export async function saveDataJson(dirHandle, photos, config = null, onProgress = null, meta = null) {
    console.log('[LP-SAVE] saveDataJson 开始, photos =', photos.length);
    let savedThumbIndex = 0;
    let lastThumbLogEnd = 0;
    const reportProgress = (completed, total, stage) => {
        if (typeof onProgress === 'function') {
            onProgress({
                completed,
                total,
                percent: total > 0 ? Math.round((completed / total) * 100) : 100,
                stage,
            });
        }
    };

    let thumbsDir;
    try {
        thumbsDir = await dirHandle.getDirectoryHandle('thumbs', { create: true });
        console.log('[LP-SAVE] thumbs 目录就绪');
    } catch (e) {
        console.error('[LP-SAVE] 创建 thumbs 目录失败:', e);
    }

    // 第一步：构建 dataEntries（纯同步计算哈希，不涉及文件写入）
    const dataEntries = await createDataEntries(photos);
    const thumbEntries = dataEntries.filter(item => item._hasBlob);
    const totalSteps = thumbEntries.length + 2;
    let completedSteps = 0;

    reportProgress(completedSteps, totalSteps, 'prepare');

    // 第二步：先写 data.json（使用现有 thumb 路径或空字符串），确保元数据先落地
    console.log('[LP-SAVE] 先写入 data.json (第一次, 仅元数据)...');
    try {
        const dataFileHandle = await dirHandle.getFileHandle('data.json', { create: true });
        const w = await dataFileHandle.createWritable();
        await w.write(JSON.stringify(buildDataPayload(dataEntries, config, meta), null, 2));
        await w.close();
        console.log('[LP-SAVE] data.json 第一次写入完成');
        completedSteps++;
        reportProgress(completedSteps, totalSteps, 'metadata-initial');
    } catch (e) {
        console.error('[LP-SAVE] data.json 第一次写入失败:', e);
    }

    // 第三步：写入缩略图，并更新 entry 中的 thumb 路径
    let savedThumbs = 0;
    if (thumbsDir) {
        for (let i = 0; i < dataEntries.length; i++) {
            const d = dataEntries[i];
            if (!d._hasBlob) continue;
            try {
                const rangeStart = savedThumbIndex + 1;
                const rangeEnd = Math.min(rangeStart + 49, thumbEntries.length);
                if (rangeStart > lastThumbLogEnd) {
                    console.log(`[LP-SAVE] 写缩略图 ${rangeStart}-${rangeEnd}`);
                    lastThumbLogEnd = rangeEnd;
                }
                const thumbFileHandle = await thumbsDir.getFileHandle(d._thumbFilename, { create: true });
                const w = await thumbFileHandle.createWritable();
                await w.write(d.photo._thumbBlob);
                await w.close();
                d.entry.thumb = `./thumbs/${d._thumbFilename}`;
                savedThumbs++;
                savedThumbIndex++;
            } catch (e) {
                console.error(`[LP-SAVE] 写缩略图失败 [${i}]:`, d.photo.id, e);
                savedThumbIndex++;
            } finally {
                completedSteps++;
                reportProgress(completedSteps, totalSteps, 'thumb');
            }
        }
    }

    // 第四步：用最终 thumb 路径更新 data.json
    console.log('[LP-SAVE] 写入 data.json (最终版), thumbs =', savedThumbs);
    try {
        const dataFileHandle = await dirHandle.getFileHandle('data.json', { create: true });
        const w = await dataFileHandle.createWritable();
        await w.write(JSON.stringify(buildDataPayload(dataEntries, config, meta), null, 2));
        await w.close();
        console.log('[LP-SAVE] data.json 最终写入完成');
        completedSteps++;
        reportProgress(completedSteps, totalSteps, 'metadata-final');
    } catch (e) {
        console.error('[LP-SAVE] data.json 最终写入失败:', e);
    }

    return savedThumbs;
}

export async function saveConfigOnly(dirHandle, photos, config, meta = null) {
    console.log('[LP-SAVE] saveConfigOnly 开始, photos =', photos.length);

    const dataEntries = await createDataEntries(photos);

    const dataFileHandle = await dirHandle.getFileHandle('data.json', { create: true });
    const w = await dataFileHandle.createWritable();
    await w.write(JSON.stringify(buildDataPayload(dataEntries, config, meta), null, 2));
    await w.close();
    console.log('[LP-SAVE] saveConfigOnly 完成');
}

export async function writePhotoEntryData(dirHandle, photos, config = null, meta = null) {
    console.log('[LP-SAVE] writePhotoEntryData 开始, photos =', photos.length);
    await ensureCacheStructure(dirHandle);
    const dataEntries = await createDataEntries(photos);

    const dataFileHandle = await dirHandle.getFileHandle('data.json', { create: true });
    const w = await dataFileHandle.createWritable();
    await w.write(JSON.stringify(buildDataPayload(dataEntries, config, meta), null, 2));
    await w.close();
}

export async function writeThumbFile(dirHandle, photo) {
    if (!photo?._thumbBlob) return null;

    // 每次直接从根目录句柄重新取得 thumbs，避免复用旧文件句柄造成状态失效。
    await ensureCacheStructure(dirHandle);
    const thumbsDir = await dirHandle.getDirectoryHandle('thumbs', { create: true });
    const thumbPath = getThumbCachePath(photo);
    const thumbFilename = thumbPath.split('/').pop();
    const thumbFileHandle = await thumbsDir.getFileHandle(thumbFilename, { create: true });
    const w = await thumbFileHandle.createWritable();
    await w.write(photo._thumbBlob);
    await w.close();
    return thumbPath;
}

export async function inspectGeneratedCache(dirHandle) {
    let dataExists = false;
    let thumbsExists = false;
    let dataSample = null;
    let thumbSampleNames = [];
    let thumbFileCount = 0;

    try {
        const dataFile = await (await dirHandle.getFileHandle('data.json')).getFile();
        dataExists = true;
        const payload = JSON.parse(await dataFile.text());
        const photoEntries = Array.isArray(payload) ? payload : Array.isArray(payload?.photos) ? payload.photos : [];
        dataSample = photoEntries.slice(0, 5);
    } catch {
        dataExists = false;
    }

    try {
        const thumbsDir = await dirHandle.getDirectoryHandle('thumbs');
        thumbsExists = true;
        for await (const [name, handle] of thumbsDir.entries()) {
            if (handle.kind !== 'file') continue;
            thumbFileCount++;
            if (thumbSampleNames.length < 5) {
                thumbSampleNames.push(name);
            }
        }
    } catch {
        thumbsExists = false;
    }

    const sampleLooksValid = Array.isArray(dataSample) && dataSample.length > 0 && dataSample.every(entry => {
        if (!entry || typeof entry !== 'object') return false;
        const hasId = typeof entry.id === 'string' && /^[0-9a-f]{16}$/i.test(entry.id);
        const hasRaw = typeof entry.raw === 'string' && entry.raw.length > 0;
        const thumbOk = entry.thumb === '' || /^\.\/thumbs\/[0-9a-f]{16}\.webp$/i.test(entry.thumb || '');
        return hasId && hasRaw && thumbOk;
    });

    const thumbNamesLookValid = thumbSampleNames.every(name => /^[0-9a-f]{16}\.webp$/i.test(name));

    return {
        dataExists,
        thumbsExists,
        thumbFileCount,
        sampleCount: dataSample ? dataSample.length : 0,
        looksGeneratedByProject: dataExists && thumbsExists && sampleLooksValid && thumbNamesLookValid,
        reasons: [
            dataExists ? '找到 data.json' : '未找到 data.json',
            thumbsExists ? `找到 thumbs/（${thumbFileCount} 个文件）` : '未找到 thumbs/',
            sampleLooksValid ? 'data.json 抽查通过' : 'data.json 抽查未通过',
            thumbNamesLookValid ? 'thumbs 文件名抽查通过' : 'thumbs 文件名抽查未通过',
        ],
    };
}

export async function deleteGeneratedCache(dirHandle, options = {}) {
    try {
        await dirHandle.removeEntry('data.json');
    } catch (e) {
        if (e?.name !== 'NotFoundError') throw e;
    }

    try {
        await dirHandle.removeEntry('thumbs', { recursive: true });
    } catch (e) {
        if (e?.name !== 'NotFoundError') throw e;
    }
}

export async function organizePhotosByDate(dirHandle, options = {}, onProgress = null) {
    const sourceScope = options.sourceScope === 'root-only' ? 'root-only' : 'recursive';
    const splitByMonth = options.splitByMonth === true;
    const concurrency = Math.max(1, Math.min(8, Number(options.concurrency) || 4));

    const files = sourceScope === 'root-only'
        ? await scanDirectoryOneLevel(dirHandle)
        : await scanDirectory(dirHandle);

    const candidates = files.filter(file => {
        const segments = file.path.split('/');
        if (segments.some(segment => /^\d{4}年$/.test(segment) || /^\d{1,2}月$/.test(segment))) {
            return false;
        }
        return true;
    });

    const total = candidates.length;
    if (typeof onProgress === 'function') {
        onProgress({
            stage: 'scan-complete',
            completed: 0,
            total,
            moved: 0,
            skipped: 0,
            percent: total > 0 ? 0 : 100,
            currentFile: '',
        });
    }

    if (total === 0) {
        return { moved: 0, skipped: 0, total: 0 };
    }

    let completed = 0;
    let moved = 0;
    let skipped = 0;
    let cursor = 0;
    const moves = [];

    const worker = async () => {
        while (true) {
            const currentIndex = cursor++;
            if (currentIndex >= candidates.length) return;

            const fileEntry = candidates[currentIndex];
            let moveResult = null;

            try {
                moveResult = await movePhotoIntoDateFolder(dirHandle, fileEntry, { splitByMonth });
                if (moveResult?.moved) {
                    moved++;
                    moves.push({ from: moveResult.from, to: moveResult.to });
                }
                else skipped++;
            } catch (error) {
                skipped++;
                console.error('[LP-ORGANIZE] 整理失败:', fileEntry.path, error);
            } finally {
                completed++;
                if (typeof onProgress === 'function') {
                    onProgress({
                        stage: 'moving',
                        completed,
                        total,
                        moved,
                        skipped,
                        percent: total > 0 ? Math.round((completed / total) * 100) : 100,
                        currentFile: fileEntry.path,
                    });
                }
            }
        }
    };

    await Promise.all(Array.from({ length: Math.min(concurrency, total) }, () => worker()));
    return { moved, skipped, total, moves };
}

export async function clearOrganizedPhotos(dirHandle, onProgress = null) {
    const files = await scanDirectory(dirHandle);
    const candidates = files.filter(file => {
        const segments = file.path.split('/');
        return segments.length > 1 && segments.some(segment => /^\d{4}年$/.test(segment) || /^\d{1,2}月$/.test(segment));
    });

    const total = candidates.length;
    if (typeof onProgress === 'function') {
        onProgress({
            stage: 'scan-complete',
            completed: 0,
            total,
            moved: 0,
            skipped: 0,
            removedDirs: 0,
            percent: total > 0 ? 0 : 100,
            currentFile: '',
        });
    }

    if (total === 0) {
        return { moved: 0, skipped: 0, total: 0, removedDirs: 0, moves: [] };
    }

    let completed = 0;
    let moved = 0;
    let skipped = 0;
    const moves = [];

    for (const fileEntry of candidates) {
        try {
            const destinationName = await findAvailableName(dirHandle, fileEntry.name);
            if (!destinationName) {
                skipped++;
                continue;
            }
            const targetHandle = await dirHandle.getFileHandle(destinationName, { create: true });
            const sourceFile = await fileEntry.fileHandle.getFile();
            const writable = await targetHandle.createWritable();
            await writable.write(sourceFile);
            await writable.close();

            await removeSourceFile(dirHandle, fileEntry.path);

            moved++;
            moves.push({ from: fileEntry.path, to: destinationName });
        } catch (error) {
            skipped++;
            console.error('[LP-CLEAR-ORGANIZE] 回收失败:', fileEntry.path, error);
        } finally {
            completed++;
            if (typeof onProgress === 'function') {
                onProgress({
                    stage: 'moving-back',
                    completed,
                    total,
                    moved,
                    skipped,
                    removedDirs: 0,
                    percent: total > 0 ? Math.round((completed / total) * 90) : 90,
                    currentFile: fileEntry.path,
                });
            }
        }
    }

    const removedDirs = await removeEmptyDirectoriesRecursively(dirHandle);

    if (typeof onProgress === 'function') {
        onProgress({
            stage: 'cleanup',
            completed: total,
            total,
            moved,
            skipped,
            removedDirs,
            percent: 100,
            currentFile: '',
        });
    }

    return { moved, skipped, total, removedDirs, moves };
}

export async function rewriteDataJsonRawPaths(dirHandle, pathReplacements = []) {
    if (!Array.isArray(pathReplacements) || pathReplacements.length === 0) {
        return { updated: 0, total: 0 };
    }

    const dataFile = await (await dirHandle.getFileHandle('data.json')).getFile();
    const payload = JSON.parse(await dataFile.text());
    const normalized = Array.isArray(payload)
        ? { photos: payload, config: null, legacyArray: true }
        : { photos: Array.isArray(payload?.photos) ? payload.photos : [], config: payload?.config || null, meta: payload?.meta || null, legacyArray: false };

    const replacementMap = new Map(pathReplacements.map(item => [item.from, item.to]));
    let updated = 0;

    normalized.photos.forEach(photo => {
        if (!photo || typeof photo.raw !== 'string') return;
        const nextRaw = replacementMap.get(photo.raw);
        if (!nextRaw || nextRaw === photo.raw) return;
        photo.raw = nextRaw;
        updated++;
    });

    const dataFileHandle = await dirHandle.getFileHandle('data.json', { create: true });
    const writable = await dataFileHandle.createWritable();
    const nextPayload = normalized.legacyArray
        ? normalized.photos
        : buildDataPayload(normalized.photos.map(entry => ({ entry })), normalized.config, normalized.meta);
    await writable.write(JSON.stringify(nextPayload, null, 2));
    await writable.close();
    return { updated, total: normalized.photos.length };
}

function buildDataPayload(dataEntries, config, meta = null) {
    if (!config && !meta) {
        return dataEntries.map(d => d.entry);
    }

    const payload = {
        photos: dataEntries.map(d => d.entry),
    };
    if (config) payload.config = config;
    if (meta) payload.meta = meta;
    return payload;
}

export function getThumbCachePath(photo, fallbackId = 'photo') {
    const id = photo?._featureId || simpleHash(photo?.id || photo?._fileEntry?.path || fallbackId);
    return `./thumbs/${id}.webp`;
}

/**
 * 基于文件内容特征的快速指纹：文件大小 + 文件头/尾采样。
 */
async function ensurePhotoFeatureId(photo, fallbackId = 'photo') {
    if (photo?._featureId) {
        return photo._featureId;
    }
    const fileHandle = photo?._fileEntry?.fileHandle;
    if (!fileHandle) {
        const fallbackHash = simpleHash(photo?.id || photo?._fileEntry?.path || fallbackId);
        if (photo) photo._featureId = fallbackHash;
        return fallbackHash;
    }

    try {
        const file = await fileHandle.getFile();
        const featureId = await computeFileFeatureId(file, fallbackId);
        if (photo) photo._featureId = featureId;
        return featureId;
    } catch {
        const fallbackHash = simpleHash(photo?.id || photo?._fileEntry?.path || fallbackId);
        if (photo) photo._featureId = fallbackHash;
        return fallbackHash;
    }
}

async function computeFileFeatureId(file, fallbackId = 'photo') {
    const sampleSize = 4096;
    const headSize = Math.min(sampleSize, file.size);
    const tailStart = Math.max(0, file.size - sampleSize);
    const [headBuffer, tailBuffer] = await Promise.all([
        file.slice(0, headSize).arrayBuffer(),
        file.slice(tailStart, file.size).arrayBuffer(),
    ]);
    const headHash = hashBytes(new Uint8Array(headBuffer));
    const tailHash = hashBytes(new Uint8Array(tailBuffer));
    const sizeHex = Math.max(0, Number(file.size) || 0).toString(16).padStart(12, '0').slice(-12);
    return `${sizeHex}${mixHex(headHash, tailHash, fallbackId)}`;
}

function hashBytes(bytes) {
    let h1 = 0xdeadbeef;
    let h2 = 0x41c6ce57;
    for (let i = 0; i < bytes.length; i++) {
        const value = bytes[i];
        h1 = Math.imul(h1 ^ value, 2654435761);
        h2 = Math.imul(h2 ^ value, 1597334677);
    }
    return finalizeHashPair(h1, h2);
}

function mixHex(headHash, tailHash, fallbackId) {
    const mixed = simpleHash(`${headHash}:${tailHash}:${fallbackId}`);
    return mixed.slice(-4);
}

function simpleHash(str) {
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < str.length; i++) {
        const ch = str.charCodeAt(i);
        h1 = Math.imul(h1 ^ ch, 2654435761);
        h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    return finalizeHashPair(h1, h2);
}

function finalizeHashPair(h1, h2) {
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}

async function scanDirectoryOneLevel(dirHandle) {
    const results = [];
    for await (const [name, handle] of dirHandle.entries()) {
        if (handle.kind !== 'file') continue;
        const dotIdx = name.lastIndexOf('.');
        const ext = dotIdx >= 0 ? name.slice(dotIdx).toLowerCase() : '';
        if (!SUPPORTED_EXTS.has(ext)) continue;
        const file = await handle.getFile();
        results.push({
            fileHandle: handle,
            path: name,
            name,
            lastModified: file.lastModified,
        });
    }
    return results;
}

async function movePhotoIntoDateFolder(rootDirHandle, fileEntry, options = {}) {
    const splitByMonth = options.splitByMonth === true;
    const metadata = await processImage(fileEntry, { includeThumb: false });
    const date = new Date((metadata.timestamp || Math.floor(fileEntry.lastModified / 1000)) * 1000);
    if (Number.isNaN(date.getTime())) {
        return { moved: false, from: fileEntry.path, to: fileEntry.path };
    }

    const yearFolderName = `${date.getFullYear()}年`;
    const monthFolderName = `${date.getMonth() + 1}月`;
    const targetDir = splitByMonth
        ? await ensureNestedDirectory(rootDirHandle, [yearFolderName, monthFolderName])
        : await ensureNestedDirectory(rootDirHandle, [yearFolderName]);

    const destinationName = await findAvailableName(targetDir, fileEntry.name);
    if (!destinationName) {
        return { moved: false, from: fileEntry.path, to: fileEntry.path };
    }
    const targetPath = splitByMonth
        ? `${yearFolderName}/${monthFolderName}/${destinationName}`
        : `${yearFolderName}/${destinationName}`;

    if (targetPath === fileEntry.path) {
        return { moved: false, from: fileEntry.path, to: fileEntry.path };
    }

    const sourceFile = await fileEntry.fileHandle.getFile();
    const targetHandle = await targetDir.getFileHandle(destinationName, { create: true });
    const writable = await targetHandle.createWritable();
    await writable.write(sourceFile);
    await writable.close();

    await removeSourceFile(rootDirHandle, fileEntry.path);
    return { moved: true, from: fileEntry.path, to: targetPath };
}

async function ensureNestedDirectory(rootDirHandle, folderNames) {
    let currentDir = rootDirHandle;
    for (const folderName of folderNames) {
        currentDir = await currentDir.getDirectoryHandle(folderName, { create: true });
    }
    return currentDir;
}

async function removeSourceFile(rootDirHandle, relativePath) {
    const parts = relativePath.split('/').filter(Boolean);
    const fileName = parts.pop();
    let currentDir = rootDirHandle;
    for (const part of parts) {
        currentDir = await currentDir.getDirectoryHandle(part);
    }
    await currentDir.removeEntry(fileName);
}

async function findAvailableName(dirHandle, originalName) {
    try {
        await dirHandle.getFileHandle(originalName);
        return null;
    } catch (error) {
        if (error?.name === 'NotFoundError') {
            return originalName;
        }
        throw error;
    }
}

async function removeEmptyDirectoriesRecursively(rootDirHandle) {
    const directories = [];

    async function collectDirectories(currentDir, currentPath = '') {
        for await (const [name, handle] of currentDir.entries()) {
            if (handle.kind !== 'directory') continue;
            if (name === 'thumbs' || name.startsWith('.')) continue;

            const nextPath = currentPath ? `${currentPath}/${name}` : name;
            directories.push(nextPath);
            await collectDirectories(handle, nextPath);
        }
    }

    await collectDirectories(rootDirHandle);
    directories.sort((a, b) => b.length - a.length);

    let removed = 0;
    for (const relativePath of directories) {
        try {
            const dirHandle = await resolveDirectoryHandle(rootDirHandle, relativePath);
            let hasEntries = false;
            for await (const _entry of dirHandle.entries()) {
                hasEntries = true;
                break;
            }

            if (!hasEntries) {
                await removeSourceDirectory(rootDirHandle, relativePath);
                removed++;
            }
        } catch (error) {
            if (error?.name !== 'NotFoundError') {
                console.error('[LP-CLEAR-ORGANIZE] 删除空目录失败:', relativePath, error);
            }
        }
    }

    return removed;
}

async function resolveDirectoryHandle(rootDirHandle, relativePath) {
    const parts = relativePath.split('/').filter(Boolean);
    let currentDir = rootDirHandle;
    for (const part of parts) {
        currentDir = await currentDir.getDirectoryHandle(part);
    }
    return currentDir;
}

async function removeSourceDirectory(rootDirHandle, relativePath) {
    const parts = relativePath.split('/').filter(Boolean);
    const dirName = parts.pop();
    let currentDir = rootDirHandle;
    for (const part of parts) {
        currentDir = await currentDir.getDirectoryHandle(part);
    }
    await currentDir.removeEntry(dirName);
}
