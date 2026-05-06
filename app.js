import PhotoSwipeLightbox from 'https://unpkg.com/photoswipe@5.4.3/dist/photoswipe-lightbox.esm.js';

// 全局状态
let photos = [];
let mapInstance = null;
let clusterIndex = null;
let markersLayer = null;
let mapPickHomeState = null;
let mapPickHomeMarker = null;
const VIEW_ROUTE_MAP = {
    'view-welcome': 'welcome',
    'view-home': 'home',
    'view-time': 'time',
    'view-map': 'map',
    'view-journey': 'travel',
};
const ROUTE_VIEW_MAP = Object.fromEntries(
    Object.entries(VIEW_ROUTE_MAP).map(([viewId, route]) => [route, viewId])
);

// 本地文件夹模式状态
let isLocalMode = false;
let lazyProcessor = null;
let LocalProcessorModule = null;
let journeyInitialized = false;
let localDirHandle = null;
let dataJsonSource = { mode: 'remote', path: '' };
let appConfig = createEmptyAppConfig();
let dataJsonMeta = null;
const RECENT_LOCAL_FOLDER_DB = 'webgallery-local-folder';
const RECENT_LOCAL_FOLDER_STORE = 'kv';
const RECENT_LOCAL_FOLDER_KEY = 'recent-local-folder';

// 各视图已渲染时的照片处理数
let mapRenderedCount = 0;
let journeyRenderedCount = 0;
let journeyPersistTimer = null;
let journeyPersistInFlight = null;
let journeyPersistStatusTimer = null;
let refreshJourneyView = null;
let localDataDirty = false;
let localMetadataPersistPromise = Promise.resolve();
let localThumbPersistPromise = Promise.resolve();
let localProtectedWorkCount = 0;
let localProtectedWaiters = [];
let localTimeRenderPendingAfterProtection = false;
const MAP_PIN_ICON_SIZE = 56;
const MAP_PIN_POINTER_HEIGHT = 10;
const MAP_PIN_SPLIT_MIN_ZOOM = 15;
const MAP_PIN_MIN_SPLIT_DISTANCE_PX = 30;
const EARTH_SEMI_MAJOR_AXIS = 6378245.0;
const EARTH_ECCENTRICITY_SQUARED = 0.00669342162296594323;
const METADATA_OVERLAY_MIN_EXPANDED_MS = 200;
let globalStatusState = { state: 'idle', text: '就绪' };
let globalStatusPending = null;
let globalStatusTimer = null;
let organizeInFlight = null;
let reverseGeocodeFallbackData = [];
let timeFilterState = createEmptyTimeFilterState();
let homeAnniversaryState = createHomeAnniversaryState();
let homeTimeDistributionMode = 'year';
let homeGeoDistributionMode = 'city';
let homeGeoListExpanded = false;
let welcomeScreenIndex = 0;
let welcomeTargetScreenIndex = 0;
let welcomeScrollAnimating = false;
let welcomeWheelUnlockTimer = null;
let welcomeScrollAnimationFrame = 0;
const HOME_TIME_BUCKET_LIMIT = 24;
const HOME_GEO_COLLAPSED_LIMIT = 3;
const HOME_ANNIVERSARY_PREVIEW_SIZE = 100;
const HOME_ANNIVERSARY_PREVIEW_GAP = 8;
const HOME_ANNIVERSARY_PREVIEW_ROWS = 2;
const THEME_STORAGE_KEY = 'webgallery-theme';
const THEME_MEDIA_QUERY = '(prefers-color-scheme: light)';
const TIMELINE_FIXED_TOP = 72;
const FALLBACK_IMAGE_URL = 'https://test.fukit.cn/autoupload/f/iuEOQni2zzuMMYRTf6nfE5eTSV6iVu92cLoELHysEBo/20260418/2RT7/0X0/fallback.webp';
const metadataOverlayState = {
    previewKey: '',
    viewerKey: '',
    viewerMode: 'preview',
    viewerHovered: false,
    viewerExpandedPinned: false,
    viewerExpandedTimer: null,
    activePswp: null,
};

function createEmptyTimeFilterState() {
    return {
        searchText: '',
        dateFrom: '',
        dateTo: '',
        gpsMode: 'all',
        devices: [],
    };
}

function createHomeAnniversaryState() {
    return {
        monthDay: '',
        initialized: false,
    };
}

function normalizeSearchText(text) {
    return String(text || '').trim().toLowerCase();
}

function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function isOutOfChina(lat, lon) {
    return lon < 72.004 || lon > 137.8347 || lat < 0.8293 || lat > 55.8271;
}

function transformChinaLat(lon, lat) {
    let result = -100.0 + 2.0 * lon + 3.0 * lat + 0.2 * lat * lat + 0.1 * lon * lat + 0.2 * Math.sqrt(Math.abs(lon));
    result += (20.0 * Math.sin(6.0 * lon * Math.PI) + 20.0 * Math.sin(2.0 * lon * Math.PI)) * 2.0 / 3.0;
    result += (20.0 * Math.sin(lat * Math.PI) + 40.0 * Math.sin(lat / 3.0 * Math.PI)) * 2.0 / 3.0;
    result += (160.0 * Math.sin(lat / 12.0 * Math.PI) + 320.0 * Math.sin(lat * Math.PI / 30.0)) * 2.0 / 3.0;
    return result;
}

function transformChinaLon(lon, lat) {
    let result = 300.0 + lon + 2.0 * lat + 0.1 * lon * lon + 0.1 * lon * lat + 0.1 * Math.sqrt(Math.abs(lon));
    result += (20.0 * Math.sin(6.0 * lon * Math.PI) + 20.0 * Math.sin(2.0 * lon * Math.PI)) * 2.0 / 3.0;
    result += (20.0 * Math.sin(lon * Math.PI) + 40.0 * Math.sin(lon / 3.0 * Math.PI)) * 2.0 / 3.0;
    result += (150.0 * Math.sin(lon / 12.0 * Math.PI) + 300.0 * Math.sin(lon / 30.0 * Math.PI)) * 2.0 / 3.0;
    return result;
}

function convertWgs84ToGcj02(lat, lon) {
    const numericLat = Number(lat);
    const numericLon = Number(lon);
    if (!Number.isFinite(numericLat) || !Number.isFinite(numericLon)) {
        return { lat: numericLat, lon: numericLon };
    }
    if (isOutOfChina(numericLat, numericLon)) {
        return { lat: numericLat, lon: numericLon };
    }

    let deltaLat = transformChinaLat(numericLon - 105.0, numericLat - 35.0);
    let deltaLon = transformChinaLon(numericLon - 105.0, numericLat - 35.0);
    const radLat = numericLat / 180.0 * Math.PI;
    let magic = Math.sin(radLat);
    magic = 1 - EARTH_ECCENTRICITY_SQUARED * magic * magic;
    const sqrtMagic = Math.sqrt(magic);
    deltaLat = (deltaLat * 180.0) / ((EARTH_SEMI_MAJOR_AXIS * (1 - EARTH_ECCENTRICITY_SQUARED)) / (magic * sqrtMagic) * Math.PI);
    deltaLon = (deltaLon * 180.0) / (EARTH_SEMI_MAJOR_AXIS / sqrtMagic * Math.cos(radLat) * Math.PI);

    return {
        lat: numericLat + deltaLat,
        lon: numericLon + deltaLon,
    };
}

function getPhotoMapCoordinate(photo) {
    if (!photo || photo.lat == null || photo.lon == null) return null;
    if (photo._mapCoordinate && Number.isFinite(photo._mapCoordinate.lat) && Number.isFinite(photo._mapCoordinate.lon)) {
        return photo._mapCoordinate;
    }
    const coordinate = convertWgs84ToGcj02(photo.lat, photo.lon);
    photo._mapCoordinate = coordinate;
    return coordinate;
}

function getPhotosWithMapCoordinate() {
    return photos.filter(photo => photo.lat != null && photo.lon != null)
        .map(photo => ({ photo, coordinate: getPhotoMapCoordinate(photo) }))
        .filter(item => item.coordinate && Number.isFinite(item.coordinate.lat) && Number.isFinite(item.coordinate.lon));
}

function normalizeSearchToken(text) {
    return String(text || '')
        .trim()
        .toLowerCase()
        .replace(/[\u2010-\u2015\u2212]/g, '-')
        .replace(/[／]/g, '/')
        .replace(/[－]/g, '-')
        .replace(/[年月]/g, '-')
        .replace(/日/g, '')
        .replace(/[.]/g, ' ')
        .replace(/\s+/g, ' ')
        .replace(/\s*[-/]\s*/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '');
}

function getSearchTerms(text) {
    const normalized = normalizeSearchText(text);
    if (!normalized) return [];
    return normalized
        .split(/\s+/)
        .map(normalizeSearchToken)
        .filter(Boolean);
}

function getPhotoResolutionTokens(photo) {
    const width = Number(photo?.width) || 0;
    const height = Number(photo?.height) || 0;
    if (!width || !height) return [];
    const shortSide = Math.min(width, height);
    const longSide = Math.max(width, height);
    return [
        `${width}x${height}`,
        `${width}*${height}`,
        `${height}x${width}`,
        `${height}*${width}`,
        `${longSide}x${shortSide}`,
        `${width} px`,
        `${height} px`,
        `${width}px`,
        `${height}px`,
        `${width}×${height}`,
    ];
}

function getRemoteDataJsonPath() {
    const params = new URLSearchParams(window.location.search);
    const normalizedPath = window.location.pathname.replace(/\\/g, '/');
    if (/\/dist\/(index\.html)?$/i.test(normalizedPath)) {
        return '../photos/data.json';
    }
    if (/\/dist\//i.test(normalizedPath)) {
        return '../photos/data.json';
    }
    return 'photos/data.json';
}

function isSupportedServerPhotoFileName(name) {
    return /\.(jpe?g|png|webp|heic|avif)$/i.test(String(name || ''));
}

function createSourceWelcomeMarkup({ title, hint, icon = '📁' }) {
    return `
        <div class="source-welcome">
            <div class="source-welcome-icon" aria-hidden="true">${icon}</div>
            <div>${title}</div>
            <div class="source-welcome-hint">${hint}</div>
        </div>`;
}

function bindSourceWelcomeActions(host) {
    const inlineOpenButton = host?.querySelector('.source-welcome-inline-button[data-action="open-local-folder"]');
    if (inlineOpenButton) {
        inlineOpenButton.addEventListener('click', () => {
            openLocalFolder();
        });
    }
}

function getServerSourceEmptyState(serverSourceState) {
    return serverSourceState?.hasPhotos
        ? {
            title: '服务器照片未生成相册',
            hint: '你可以直接打开 <button type="button" class="source-welcome-inline-button" data-action="open-local-folder">本地文件夹</button> 选择照片目录，<br>或者联系管理员生成相册后刷新页面。'
        }
        : {
            title: '暂无服务器数据',
            hint: '你可以直接打开 <button type="button" class="source-welcome-inline-button" data-action="open-local-folder">本地文件夹</button> 选择照片目录。'
        };
}

function renderSourceWelcomeState({ title, hint, icon = '📁' }) {
    const grid = document.getElementById('photo-grid');
    const timeline = document.getElementById('timeline');
    const filterBar = document.getElementById('time-filter-bar');
    const toggleButton = document.getElementById('time-filter-toggle');

    renderJourneyEmptyState({ title, hint });
    resetTimeline(timeline);
    grid.classList.remove('local-grid-mode');
    grid.classList.add('photo-grid--welcome');
    setTimeFilterCollapsed(filterBar, toggleButton, true);
    grid.innerHTML = createSourceWelcomeMarkup({ title, hint, icon });
    bindSourceWelcomeActions(grid);

    updateTimeFilterOffset();
}

function updateWelcomePagination(index = 0) {
    const safeIndex = Math.max(0, Math.min(2, Number(index) || 0));
    welcomeScreenIndex = safeIndex;
    const welcomeExperience = document.getElementById('welcome-experience');
    if (welcomeExperience) {
        welcomeExperience.style.setProperty('--welcome-active-screen', String(safeIndex));
    }
    document.querySelectorAll('.welcome-rail__index').forEach((node) => {
        const nodeIndex = Number(node.getAttribute('data-screen'));
        node.classList.toggle('is-active', nodeIndex === safeIndex);
    });
    document.querySelectorAll('.welcome-screen').forEach((node) => {
        const nodeIndex = Number(node.getAttribute('data-screen'));
        node.classList.toggle('is-current', nodeIndex === safeIndex);
        node.classList.toggle('is-before', nodeIndex < safeIndex);
        node.classList.toggle('is-after', nodeIndex > safeIndex);
    });
}

function scrollWelcomeToIndex(scrollHost, nextIndex) {
    if (!scrollHost) return;
    const safeIndex = Math.max(0, Math.min(2, Number(nextIndex) || 0));
    const startTop = scrollHost.scrollTop;
    const targetTop = safeIndex * scrollHost.clientHeight;
    if (Math.abs(targetTop - startTop) < 1) {
        welcomeTargetScreenIndex = safeIndex;
        updateWelcomePagination(safeIndex);
        welcomeScreenIndex = safeIndex;
        welcomeScrollAnimating = false;
        return;
    }

    if (welcomeScrollAnimationFrame) {
        window.cancelAnimationFrame(welcomeScrollAnimationFrame);
        welcomeScrollAnimationFrame = 0;
    }

    welcomeTargetScreenIndex = safeIndex;
    welcomeScrollAnimating = true;
    updateWelcomePagination(safeIndex);
    window.clearTimeout(welcomeWheelUnlockTimer);

    const duration = 460;
    const startTime = performance.now();
    const easeInOutCubic = (progress) => {
        if (progress < 0.5) {
            return 4 * progress * progress * progress;
        }
        return 1 - Math.pow(-2 * progress + 2, 3) / 2;
    };

    const tick = (now) => {
        const elapsed = now - startTime;
        const progress = Math.min(1, elapsed / duration);
        const easedProgress = easeInOutCubic(progress);
        scrollHost.scrollTop = startTop + (targetTop - startTop) * easedProgress;
        if (progress < 1) {
            welcomeScrollAnimationFrame = window.requestAnimationFrame(tick);
            return;
        }
        scrollHost.scrollTop = targetTop;
        welcomeScreenIndex = welcomeTargetScreenIndex;
        welcomeScrollAnimating = false;
        welcomeScrollAnimationFrame = 0;
    };

    welcomeScrollAnimationFrame = window.requestAnimationFrame(tick);
}

function bindWelcomeInteractions() {
    const openButtons = [
        document.getElementById('welcome-open-local'),
        document.getElementById('welcome-open-local-secondary')
    ].filter(Boolean);
    openButtons.forEach((button) => {
        if (button.dataset.bound === 'true') return;
        button.dataset.bound = 'true';
        button.addEventListener('click', () => {
            openLocalFolder();
        });
    });

    const scrollHost = document.getElementById('welcome-scroll');
    if (!scrollHost || scrollHost.dataset.bound === 'true') return;
    scrollHost.dataset.bound = 'true';

    document.querySelectorAll('.welcome-scroll-cue').forEach((button) => {
        if (button.dataset.bound === 'true') return;
        button.dataset.bound = 'true';
        button.addEventListener('click', () => {
            const direction = button.getAttribute('data-scroll-direction') === 'prev' ? -1 : 1;
            scrollWelcomeToIndex(scrollHost, welcomeScreenIndex + direction);
        });
    });

    const syncWelcomeIndex = () => {
        if (welcomeScrollAnimating) {
            updateWelcomePagination(welcomeTargetScreenIndex);
            return;
        }
        const nextIndex = Math.round(scrollHost.scrollTop / Math.max(1, scrollHost.clientHeight));
        welcomeTargetScreenIndex = nextIndex;
        updateWelcomePagination(nextIndex);
    };

    scrollHost.addEventListener('wheel', (event) => {
        if (Math.abs(event.deltaY) < 10) return;
        event.preventDefault();
        if (welcomeScrollAnimating) return;
        const direction = event.deltaY > 0 ? 1 : -1;
        scrollWelcomeToIndex(scrollHost, welcomeScreenIndex + direction);
    }, { passive: false });

    window.addEventListener('resize', () => {
        scrollHost.scrollTop = welcomeScreenIndex * scrollHost.clientHeight;
    }, { passive: true });

    scrollHost.addEventListener('scroll', syncWelcomeIndex, { passive: true });
    syncWelcomeIndex();
}

async function detectServerSourceState() {
    const dataJsonPath = getRemoteDataJsonPath();
    const photosRoot = dataJsonPath.replace(/data\.json(?:\?.*)?$/i, '');

    try {
        const response = await fetch(photosRoot);
        if (!response.ok) {
            return { hasJson: false, hasPhotos: false };
        }

        const html = await response.text();
        const hasJson = /href=["'][^"']*data\.json(?:[?#][^"']*)?["']/i.test(html);
        const hasPhotos = Array.from(html.matchAll(/href=["']([^"']+)["']/gi))
            .map((match) => decodeURIComponent(match[1] || '').split('/').pop() || '')
            .some((name) => isSupportedServerPhotoFileName(name));

        return { hasJson, hasPhotos };
    } catch {
        return { hasJson: false, hasPhotos: false };
    }
}

function normalizeAppRoute(route) {
    const normalizedRoute = String(route || '').trim().toLowerCase();
    return ROUTE_VIEW_MAP[normalizedRoute] ? normalizedRoute : 'home';
}

function hasExplicitRouteInLocation() {
    return Boolean(String(window.location.hash || '').replace(/^#\/?/, '').trim());
}

function shouldDefaultToWelcome(serverSourceState) {
    return !hasExplicitRouteInLocation() && !serverSourceState?.hasJson;
}

function getCurrentRouteFromLocation() {
    const hash = window.location.hash.replace(/^#\/?/, '');
    return normalizeAppRoute(hash);
}

function buildRouteUrl(route) {
    const normalizedRoute = normalizeAppRoute(route);
    const url = new URL(window.location.href);
    url.hash = `/${normalizedRoute}`;
    return url.toString();
}

function resolveRemoteAssetPath(assetPath) {
    if (!assetPath) return '';
    if (assetPath.startsWith('blob:') || assetPath.startsWith('data:')) return assetPath;
    if (/^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(assetPath) || assetPath.startsWith('//')) return assetPath;

    const remotePath = dataJsonSource?.mode === 'remote' ? dataJsonSource.path : '';
    if (!remotePath) return assetPath;

    try {
        return new URL(assetPath, new URL(remotePath, window.location.href)).toString();
    } catch {
        return assetPath;
    }
}

function getPhotoThumbSrc(photo) {
    const thumbPath = typeof photo?.thumb === 'string' ? photo.thumb : '';
    if (!thumbPath) return '';
    return dataJsonSource?.mode === 'remote'
        ? resolveRemoteAssetPath(thumbPath)
        : thumbPath;
}

function getPhotoFullSrc(photo) {
    const rawPath = typeof photo?.raw === 'string' ? photo.raw : '';
    if (!rawPath) return '';
    return encodePhotoPath(rawPath);
}

function bindFallbackImage(img, photo) {
    if (!img) return;
    img.addEventListener('error', () => {
        if (img.dataset.fallbackApplied === 'true') return;
        img.dataset.fallbackApplied = 'true';
        img.src = FALLBACK_IMAGE_URL;
        img.removeAttribute('srcset');
        img.alt = formatPhotoFileName(photo);
    });
}

function bindFallbackLink(link, photo) {
    if (!link) return;

    const originalSrc = getPhotoFullSrc(photo);
    if (!originalSrc) {
        link.href = FALLBACK_IMAGE_URL;
        link.setAttribute('data-pswp-width', '1200');
        link.setAttribute('data-pswp-height', '1200');
        return;
    }

    link.addEventListener('click', async () => {
        if (link.dataset.fullFallbackChecked === 'true') return;
        link.dataset.fullFallbackChecked = 'true';
        try {
            const response = await fetch(originalSrc, { method: 'HEAD' });
            if (!response.ok) throw new Error('missing');
        } catch {
            link.href = FALLBACK_IMAGE_URL;
            link.setAttribute('data-pswp-width', '1200');
            link.setAttribute('data-pswp-height', '1200');
        }
    }, { once: true });
}

function openRecentLocalFolderStore() {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(RECENT_LOCAL_FOLDER_DB, 1);
        request.onupgradeneeded = () => {
            const db = request.result;
            if (!db.objectStoreNames.contains(RECENT_LOCAL_FOLDER_STORE)) {
                db.createObjectStore(RECENT_LOCAL_FOLDER_STORE);
            }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error('无法打开最近文件夹缓存。'));
    });
}

async function readRecentLocalFolderRecord() {
    if (!('indexedDB' in window)) return null;
    const db = await openRecentLocalFolderStore();
    try {
        return await new Promise((resolve, reject) => {
            const transaction = db.transaction(RECENT_LOCAL_FOLDER_STORE, 'readonly');
            const store = transaction.objectStore(RECENT_LOCAL_FOLDER_STORE);
            const request = store.get(RECENT_LOCAL_FOLDER_KEY);
            request.onsuccess = () => resolve(request.result || null);
            request.onerror = () => reject(request.error || new Error('读取最近文件夹缓存失败。'));
        });
    } finally {
        db.close();
    }
}

async function writeRecentLocalFolderRecord(dirHandle, openedAt = Date.now()) {
    if (!('indexedDB' in window) || !dirHandle) return;
    const db = await openRecentLocalFolderStore();
    try {
        await new Promise((resolve, reject) => {
            const transaction = db.transaction(RECENT_LOCAL_FOLDER_STORE, 'readwrite');
            const store = transaction.objectStore(RECENT_LOCAL_FOLDER_STORE);
            const record = {
                handle: dirHandle,
                openedAt,
                folderName: typeof dirHandle.name === 'string' ? dirHandle.name : '',
            };
            const request = store.put(record, RECENT_LOCAL_FOLDER_KEY);
            request.onsuccess = () => resolve();
            request.onerror = () => reject(request.error || new Error('写入最近文件夹缓存失败。'));
        });
    } finally {
        db.close();
    }
}

async function clearRecentLocalFolderRecord() {
    if (!('indexedDB' in window)) return;
    const db = await openRecentLocalFolderStore();
    try {
        await new Promise((resolve, reject) => {
            const transaction = db.transaction(RECENT_LOCAL_FOLDER_STORE, 'readwrite');
            const store = transaction.objectStore(RECENT_LOCAL_FOLDER_STORE);
            const request = store.delete(RECENT_LOCAL_FOLDER_KEY);
            request.onsuccess = () => resolve();
            request.onerror = () => reject(request.error || new Error('清理最近文件夹缓存失败。'));
        });
    } finally {
        db.close();
    }
}

async function ensureDirectoryHandleReadable(dirHandle) {
    if (!dirHandle) return false;
    const options = { mode: 'readwrite' };
    if (typeof dirHandle.queryPermission === 'function') {
        const current = await dirHandle.queryPermission(options);
        if (current === 'granted') return true;
        if (current === 'denied') return false;
    }
    if (typeof dirHandle.requestPermission === 'function') {
        const result = await dirHandle.requestPermission(options);
        return result === 'granted';
    }
    return true;
}

function formatRecentOpenedAt(openedAt) {
    const value = Number(openedAt);
    if (!Number.isFinite(value) || value <= 0) return '未知时间';
    return new Date(value).toLocaleString('zh-CN');
}

async function tryOpenRecentLocalFolder() {
    if (!window.showDirectoryPicker || !('indexedDB' in window)) return false;

    try {
        const record = await readRecentLocalFolderRecord();
        const dirHandle = record?.handle;
        if (!dirHandle) return false;

        const isReadable = await ensureDirectoryHandleReadable(dirHandle);
        if (!isReadable) {
            await clearRecentLocalFolderRecord();
            return false;
        }

        const folderName = record.folderName || dirHandle.name || '未命名文件夹';
        const openedAtText = formatRecentOpenedAt(record.openedAt);
        const confirmed = confirm(`检测到上次打开的本地文件夹：${folderName}\n上次打开时间：${openedAtText}\n\n是否直接打开该文件夹？`);
        if (!confirmed) return false;

        await loadFromLocal(dirHandle);
        return true;
    } catch (error) {
        console.warn('检查最近打开的本地文件夹失败:', error);
        return false;
    }
}

function formatPhotoDateTime(photo) {
    const timestamp = Number(photo?.timestamp) || 0;
    if (!timestamp) return '时间未知';
    return new Date(timestamp * 1000).toLocaleString('zh-CN');
}

function formatPhotoDate(photo) {
    const timestamp = Number(photo?.timestamp) || 0;
    if (!timestamp) return '日期未知';
    return new Date(timestamp * 1000).toLocaleDateString('zh-CN');
}

function formatMonthDayLabel(monthDay) {
    const match = String(monthDay || '').match(/^(\d{2})-(\d{2})$/);
    if (!match) return '今日';
    return `${Number(match[1])}月${Number(match[2])}日`;
}

function formatMonthDayDateInputValue(monthDay) {
    const safeMonthDay = String(monthDay || '').match(/^(\d{2})-(\d{2})$/);
    if (!safeMonthDay) return '';
    return `2000-${safeMonthDay[1]}-${safeMonthDay[2]}`;
}

function formatMonthDayInputDisplayValue(monthDay) {
    const safeMonthDay = String(monthDay || '').match(/^(\d{2})-(\d{2})$/);
    if (!safeMonthDay) return '';
    return `${Number(safeMonthDay[1])}月${Number(safeMonthDay[2])}日`;
}

function getDefaultHomeAnniversaryMonthDay() {
    const today = new Date();
    const month = String(today.getMonth() + 1).padStart(2, '0');
    const day = String(today.getDate()).padStart(2, '0');
    return `${month}-${day}`;
}

function normalizeHomeAnniversaryMonthDay(value) {
    const normalized = String(value || '').trim();
    const fullDateMatch = normalized.match(/^\d{4}-(\d{2})-(\d{2})$/);
    if (fullDateMatch) {
        return `${fullDateMatch[1]}-${fullDateMatch[2]}`;
    }
    const chineseMonthDayMatch = normalized.match(/^(\d{1,2})月(\d{1,2})日?$/);
    if (chineseMonthDayMatch) {
        const month = Number(chineseMonthDayMatch[1]);
        const day = Number(chineseMonthDayMatch[2]);
        if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
            return `${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        }
        return '';
    }
    const slashMonthDayMatch = normalized.match(/^(\d{1,2})[./-](\d{1,2})$/);
    if (slashMonthDayMatch) {
        const month = Number(slashMonthDayMatch[1]);
        const day = Number(slashMonthDayMatch[2]);
        if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
            return `${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        }
        return '';
    }
    const monthDayMatch = normalized.match(/^(\d{2})-(\d{2})$/);
    return monthDayMatch ? `${monthDayMatch[1]}-${monthDayMatch[2]}` : '';
}

function shiftHomeAnniversaryMonthDay(monthDay, offsetDays) {
    const safeValue = normalizeHomeAnniversaryMonthDay(monthDay) || getDefaultHomeAnniversaryMonthDay();
    const [monthText, dayText] = safeValue.split('-');
    const baseDate = new Date(2000, Number(monthText) - 1, Number(dayText));
    baseDate.setDate(baseDate.getDate() + offsetDays);
    const shiftedMonth = String(baseDate.getMonth() + 1).padStart(2, '0');
    const shiftedDay = String(baseDate.getDate()).padStart(2, '0');
    return `${shiftedMonth}-${shiftedDay}`;
}

function formatPhotoFileName(photo) {
    const rawPath = typeof photo?.raw === 'string' ? photo.raw : '';
    const sourcePath = photo?._fileEntry?.path || rawPath || photo?.id || '';
    return sourcePath.split('/').pop() || sourcePath.split('\\').pop() || '未命名照片';
}

function formatPhotoPath(photo) {
    const rawPath = typeof photo?.raw === 'string' && !photo.raw.startsWith('blob:') ? photo.raw : '';
    return photo?._fileEntry?.path || rawPath || photo?.id || '路径未知';
}

function formatGpsDmsCoordinate(value, positiveLabel, negativeLabel) {
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return '';

    const absolute = Math.abs(numeric);
    const degrees = Math.floor(absolute);
    const minutesFloat = (absolute - degrees) * 60;
    const minutes = Math.floor(minutesFloat);
    const seconds = (minutesFloat - minutes) * 60;
    const direction = numeric >= 0 ? positiveLabel : negativeLabel;
    const secondsText = seconds.toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1');

    return `${direction} ${degrees}°${minutes}'${secondsText}"`;
}

function getPhotoAltitude(photo) {
    const candidates = [
        photo?.exif?.gpsAltitude,
        photo?.exif?.altitude,
        photo?.exif?.GPSAltitude,
        photo?.gpsAltitude,
        photo?.altitude,
    ];
    const value = candidates.find(item => Number.isFinite(Number(item)));
    return value == null ? null : Number(value);
}

function formatPhotoAltitude(photo) {
    const altitude = getPhotoAltitude(photo);
    if (!Number.isFinite(altitude)) return '';
    return `${altitude.toFixed(1).replace(/\.0$/, '')}m`;
}

function getPhotoCityName(photo) {
    const key = normalizeCoordinateKey(photo?.lat, photo?.lon);
    const city = key ? cityCache[key] : '';
    if (city && city !== '未知地点') return city;
    const directCity = String(photo?.city || '').trim();
    if (!directCity || directCity === '未知地点') return '';
    return directCity;
}

function formatPhotoGeoTag(photo) {
    if (photo?.lat == null || photo?.lon == null) return '无定位';
    const latitude = formatGpsDmsCoordinate(photo.lat, 'N', 'S');
    const longitude = formatGpsDmsCoordinate(photo.lon, 'E', 'W');
    const altitude = formatPhotoAltitude(photo);
    const city = getPhotoCityName(photo);
    const suffix = city ? `（${city}）` : '';
    const base = [latitude, longitude, altitude].filter(Boolean).join(', ');
    return `${base}${suffix}`;
}

function formatPhotoGeoTagCompact(photo) {
    if (photo?.lat == null || photo?.lon == null) return '无定位';
    const lat = Number(photo.lat);
    const lon = Number(photo.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return '无定位';
    const latitude = `${lat >= 0 ? 'N' : 'S'} ${Math.abs(lat).toFixed(0)}°`;
    const longitude = `${lon >= 0 ? 'E' : 'W'} ${Math.abs(lon).toFixed(0)}°`;
    return `${latitude}, ${longitude}`;
}

function formatPhotoSize(photo) {
    const width = Number(photo?.width) || 0;
    const height = Number(photo?.height) || 0;
    if (!width || !height) return '尺寸未知';
    return `${width} × ${height}`;
}

function formatPhotoMegapixels(photo) {
    const width = Number(photo?.width) || 0;
    const height = Number(photo?.height) || 0;
    if (!width || !height) return '';
    const megaPixels = width * height / 1000000;
    return `${megaPixels.toFixed(1).replace(/\.0$/, '')} MP`;
}

function formatPhotoFileSize(photo) {
    const sizeBytes = Number(photo?.sizeBytes);
    if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) return '';
    return `${(sizeBytes / 1024 / 1024).toFixed(1).replace(/\.0$/, '')} MB`;
}

function formatPhotoMime(photo) {
    const mimeType = String(photo?.exif?.mimeType || '').trim();
    if (/^[a-z]+\/[a-z0-9.+-]+$/i.test(mimeType)) {
        const subtype = mimeType.split('/')[1] || '';
        return subtype.toUpperCase();
    }

    const pathSource = [photo?._fileEntry?.path, photo?.id, photo?.raw]
        .find(value => typeof value === 'string' && value && !value.startsWith('blob:')) || '';
    const match = pathSource.match(/\.([a-z0-9]{2,5})$/i);
    return match ? match[1].toUpperCase() : '';
}

function formatExposureTime(value) {
    const numeric = Number(value);
    if (!numeric || Number.isNaN(numeric)) return '';
    if (numeric >= 1) {
        return `${numeric.toFixed(numeric >= 10 ? 0 : 1).replace(/\.0$/, '')} s`;
    }
    return `1/${Math.round(1 / numeric)} s`;
}

function formatFNumber(value) {
    const numeric = Number(value);
    if (!numeric || Number.isNaN(numeric)) return '';
    return `f${numeric.toFixed(numeric >= 10 ? 0 : 2).replace(/0+$/, '').replace(/\.$/, '')}`;
}

function formatFocalLength(value) {
    const numeric = Number(value);
    if (!numeric || Number.isNaN(numeric)) return '';
    return `${numeric.toFixed(numeric >= 10 ? 0 : 1).replace(/\.0$/, '')} mm`;
}

function formatExposureBias(value) {
    const numeric = Number(value);
    if (Number.isNaN(numeric) || !Number.isFinite(numeric)) return '';
    return `${numeric > 0 ? '+' : ''}${numeric.toFixed(1).replace(/\.0$/, '')} ev`;
}

function formatPhotoDevice(photo) {
    const make = String(photo?.exif?.make || '').trim();
    const model = String(photo?.exif?.model || '').trim();
    return [make, model].filter(Boolean).join(' ') || '未知设备';
}

function getPhotoDeviceName(photo) {
    const make = String(photo?.exif?.make || '').trim();
    const model = String(photo?.exif?.model || '').trim();
    const value = [make, model].filter(Boolean).join(' ').trim();
    return value || '';
}

function getPhotoProvinceName(photo) {
    const cityName = getPhotoCityName(photo);
    const normalizedCityName = String(cityName || '').trim();
    if (normalizedCityName) {
        const province = reverseGeocodeFallbackData.find((item) => {
            const provinceName = String(item?.name || '').trim();
            if (!provinceName) return false;
            if (provinceName === normalizedCityName) return true;
            return Array.isArray(item?.cities) && item.cities.some(city => String(city?.name || '').trim() === normalizedCityName);
        });
        if (province?.name) {
            return String(province.name).trim();
        }
    }

    const lat = Number(photo?.lat);
    const lon = Number(photo?.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return '';
    const matchedProvince = reverseGeocodeFallbackData.find((item) => (
        lat >= Number(item?.minLat) && lat <= Number(item?.maxLat)
        && lon >= Number(item?.minLon) && lon <= Number(item?.maxLon)
    ));
    return String(matchedProvince?.name || '').trim();
}

function formatHomeGeoCityLabel(item) {
    const provinceName = String(item?.provinceName || '').trim();
    const cityName = String(item?.cityName || '').trim();
    if (!cityName) {
        return provinceName ? `${provinceName} · 其他城市` : '其他城市';
    }
    if (!provinceName || provinceName === cityName) {
        return cityName;
    }
    return `${provinceName} · ${cityName}`;
}

function formatMonthKey(timestamp) {
    const date = new Date((Number(timestamp) || 0) * 1000);
    if (Number.isNaN(date.getTime())) return '';
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

function formatMonthIndexKey(timestamp) {
    const date = new Date((Number(timestamp) || 0) * 1000);
    if (Number.isNaN(date.getTime())) return '';
    return String(date.getMonth() + 1).padStart(2, '0');
}

function formatMonthLabel(monthKey) {
    const match = String(monthKey || '').match(/^(\d{4})-(\d{2})$/);
    if (!match) return String(monthKey || '');
    return `${match[1]}年${Number(match[2])}月`;
}

function formatYearLabel(yearKey) {
    const yearText = String(yearKey || '').trim();
    return yearText ? `${yearText}年` : '未知年份';
}

function formatMonthIndexLabel(monthKey) {
    const monthNumber = Number(monthKey);
    return Number.isFinite(monthNumber) && monthNumber > 0 ? `${monthNumber}月` : '未知月份';
}

function formatHomeStatNumber(value) {
    return new Intl.NumberFormat('zh-CN').format(Number(value) || 0);
}

function getStablePhotoSample(items) {
    const source = Array.isArray(items) ? items : [];
    if (!source.length) return null;
    return source
        .slice()
        .sort((left, right) => {
            const leftKey = String(left?.id || left?._fileEntry?.path || left?.raw || '');
            const rightKey = String(right?.id || right?._fileEntry?.path || right?.raw || '');
            return leftKey.localeCompare(rightKey);
        })[0] || null;
}

function buildHomeDashboardData(photoList) {
    const source = Array.isArray(photoList) ? photoList : [];
    const monthlyMap = new Map();
    const monthOfYearMap = new Map();
    const yearlyMap = new Map();
    const cityGeoMap = new Map();
    const provinceGeoMap = new Map();
    let earliestTimestamp = null;
    let latestTimestamp = null;
    let locatedCount = 0;

    source.forEach((photo) => {
        const timestamp = Number(photo?.timestamp);
        if (Number.isFinite(timestamp) && timestamp > 0) {
            const monthKey = formatMonthKey(timestamp);
            const monthIndexKey = formatMonthIndexKey(timestamp);
            const yearKey = String(new Date(timestamp * 1000).getFullYear());
            if (monthKey) {
                monthlyMap.set(monthKey, (monthlyMap.get(monthKey) || 0) + 1);
            }
            if (monthIndexKey) {
                monthOfYearMap.set(monthIndexKey, (monthOfYearMap.get(monthIndexKey) || 0) + 1);
            }
            yearlyMap.set(yearKey, (yearlyMap.get(yearKey) || 0) + 1);
            earliestTimestamp = earliestTimestamp == null ? timestamp : Math.min(earliestTimestamp, timestamp);
            latestTimestamp = latestTimestamp == null ? timestamp : Math.max(latestTimestamp, timestamp);
        }

        const cityName = getPhotoCityName(photo);
        const provinceName = getPhotoProvinceName(photo);
        if (!cityName && !provinceName) return;
        locatedCount += 1;
        if (cityName) {
            const cityKey = `${provinceName}||${cityName}`;
            const existingCity = cityGeoMap.get(cityKey) || { provinceName, cityName, count: 0, photos: [] };
            existingCity.count += 1;
            existingCity.photos.push(photo);
            cityGeoMap.set(cityKey, existingCity);
        }
        if (provinceName) {
            const existingProvince = provinceGeoMap.get(provinceName) || { provinceName, cityName: '', count: 0, photos: [] };
            existingProvince.count += 1;
            existingProvince.photos.push(photo);
            provinceGeoMap.set(provinceName, existingProvince);
        }
    });

    return {
        total: source.length,
        locatedCount,
        earliestTimestamp,
        latestTimestamp,
        yearly: Array.from(yearlyMap.entries())
            .sort((a, b) => a[0].localeCompare(b[0]))
            .map(([yearKey, count]) => ({ yearKey, label: formatYearLabel(yearKey), count })),
        monthOfYear: Array.from({ length: 12 }, (_, index) => {
            const monthKey = String(index + 1).padStart(2, '0');
            return {
                monthKey,
                label: formatMonthIndexLabel(monthKey),
                count: monthOfYearMap.get(monthKey) || 0,
            };
        }),
        monthly: Array.from(monthlyMap.entries())
            .sort((a, b) => a[0].localeCompare(b[0]))
            .map(([monthKey, count]) => ({ monthKey, label: formatMonthLabel(monthKey), count })),
        geo: {
            city: Array.from(cityGeoMap.values())
                .sort((a, b) => b.count - a.count)
                .slice(0, 12),
            province: Array.from(provinceGeoMap.values())
                .sort((a, b) => b.count - a.count)
                .slice(0, 12),
        },
    };
}

function getDisplayedHomeTimeBuckets(data) {
    const source = homeTimeDistributionMode === 'month' ? data.monthOfYear : data.yearly;
    const limit = homeTimeDistributionMode === 'month' ? 12 : 12;
    return source.length > limit ? source.slice(source.length - limit) : source;
}

function syncHomeTimeToggleState() {
    document.querySelectorAll('#home-time-toggle .home-time-toggle__btn').forEach((button) => {
        const isActive = button.dataset.mode === homeTimeDistributionMode;
        button.classList.toggle('is-active', isActive);
        button.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    });
}

function initHomeTimeToggle() {
    const toggleEl = document.getElementById('home-time-toggle');
    if (!toggleEl || toggleEl.dataset.bound === 'true') return;

    toggleEl.addEventListener('click', (event) => {
        const button = event.target.closest('.home-time-toggle__btn');
        if (!button) return;
        const nextMode = button.dataset.mode === 'month' ? 'month' : 'year';
        if (nextMode === homeTimeDistributionMode) return;
        homeTimeDistributionMode = nextMode;
        syncHomeTimeToggleState();
        renderHomeDashboard(getFilteredPhotos());
    });

    toggleEl.dataset.bound = 'true';
    syncHomeTimeToggleState();
}

function syncHomeGeoToggleState() {
    document.querySelectorAll('#home-geo-toggle .home-time-toggle__btn').forEach((button) => {
        const isActive = button.dataset.mode === homeGeoDistributionMode;
        button.classList.toggle('is-active', isActive);
        button.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    });
}

function initHomeGeoToggle() {
    const toggleEl = document.getElementById('home-geo-toggle');
    if (!toggleEl || toggleEl.dataset.bound === 'true') return;

    toggleEl.addEventListener('click', (event) => {
        const button = event.target.closest('.home-time-toggle__btn');
        if (!button) return;
        const nextMode = button.dataset.mode === 'province' ? 'province' : 'city';
        if (nextMode === homeGeoDistributionMode) return;
        homeGeoDistributionMode = nextMode;
        homeGeoListExpanded = false;
        syncHomeGeoToggleState();
        renderHomeDashboard(getFilteredPhotos());
    });

    toggleEl.dataset.bound = 'true';
    syncHomeGeoToggleState();
}

async function renderHomeDashboard(photoList = photos) {
    const homeDashboardEl = document.getElementById('home-dashboard');
    const homeShellEl = homeDashboardEl?.querySelector('.home-dashboard__shell');
    const heroEl = homeDashboardEl?.querySelector('.home-dashboard__hero');
    const gridEl = homeDashboardEl?.querySelector('.home-dashboard__grid');
    const statsEl = document.getElementById('home-dashboard-stats');
    const timeMetaEl = document.getElementById('home-time-meta');
    const timeChartEl = document.getElementById('home-time-chart');
    const geoMetaEl = document.getElementById('home-geo-meta');
    const geoListEl = document.getElementById('home-geo-list');
    if (!homeDashboardEl || !homeShellEl || !heroEl || !gridEl || !statsEl || !timeMetaEl || !timeChartEl || !geoMetaEl || !geoListEl) return;

    const totalCount = Array.isArray(photoList) ? photoList.length : 0;
    const hasServerData = totalCount > 0;
    homeDashboardEl.classList.toggle('is-empty', !hasServerData);

    let emptyWelcomeEl = homeShellEl.querySelector('.home-dashboard__empty');
    if (!hasServerData) {
        const emptyState = getServerSourceEmptyState(await detectServerSourceState());
        if (!emptyWelcomeEl) {
            emptyWelcomeEl = document.createElement('div');
            emptyWelcomeEl.className = 'home-dashboard__empty photo-grid--welcome';
            homeShellEl.appendChild(emptyWelcomeEl);
        }
        emptyWelcomeEl.innerHTML = createSourceWelcomeMarkup(emptyState);
        bindSourceWelcomeActions(emptyWelcomeEl);
        return;
    }

    emptyWelcomeEl?.remove();

    const data = buildHomeDashboardData(photoList);
    const displayedTimeBuckets = getDisplayedHomeTimeBuckets(data);
    const maxTimeBucketCount = displayedTimeBuckets.reduce((max, item) => Math.max(max, item.count), 0);
    const displayedGeoItems = homeGeoDistributionMode === 'province' ? data.geo.province : data.geo.city;
    const maxGeoCount = displayedGeoItems.reduce((max, item) => Math.max(max, item.count), 0);
    const rangeText = data.earliestTimestamp && data.latestTimestamp
        ? `${new Date(data.earliestTimestamp * 1000).toLocaleDateString('zh-CN')} - ${new Date(data.latestTimestamp * 1000).toLocaleDateString('zh-CN')}`
        : '暂无时间数据';

    statsEl.innerHTML = `
        <div class="home-stat-pill">
            <span class="home-stat-pill__label">照片总数</span>
            <strong class="home-stat-pill__value">${formatHomeStatNumber(data.total)}</strong>
        </div>
        <div class="home-stat-pill">
            <span class="home-stat-pill__label">有定位照片</span>
            <strong class="home-stat-pill__value">${formatHomeStatNumber(data.locatedCount)}</strong>
        </div>
        <div class="home-stat-pill">
            <span class="home-stat-pill__label">时间跨度</span>
            <strong class="home-stat-pill__value">${escapeHtml(rangeText)}</strong>
        </div>`;

    timeMetaEl.textContent = displayedTimeBuckets.length
        ? `${homeTimeDistributionMode === 'month' ? '按月' : '按年'} · ${displayedTimeBuckets.length} 个时间桶`
        : '暂无时间数据';
    if (!displayedTimeBuckets.length) {
        timeChartEl.innerHTML = '<div class="home-empty-state">还没有可用的拍摄时间数据。</div>';
    } else {
        timeChartEl.innerHTML = displayedTimeBuckets.map((item) => {
            const height = maxTimeBucketCount > 0 ? Math.max(10, Math.round(item.count / maxTimeBucketCount * 100)) : 0;
            const label = homeTimeDistributionMode === 'month'
                ? item.label
                : item.label.replace('年', '');
            return `
                <div class="home-time-bar" title="${escapeHtml(item.label)}: ${item.count} 张">
                    <div class="home-time-bar__value">${item.count}</div>
                    <div class="home-time-bar__track">
                        <div class="home-time-bar__fill" style="height:${height}%"></div>
                    </div>
                    <div class="home-time-bar__label">${escapeHtml(label)}</div>
                </div>`;
        }).join('');
    }
    initHomeTimeToggle();
    syncHomeTimeToggleState();

    initHomeGeoToggle();
    syncHomeGeoToggleState();

    geoMetaEl.textContent = displayedGeoItems.length ? `${homeGeoDistributionMode === 'province' ? '按省' : '按市'} · Top ${displayedGeoItems.length}` : '暂无定位';
    if (!displayedGeoItems.length) {
        geoListEl.innerHTML = '<div class="home-empty-state">还没有足够的地理信息来生成空间分布。</div>';
        return;
    }

    const hasGeoOverflow = displayedGeoItems.length > HOME_GEO_COLLAPSED_LIMIT;
    const visibleGeoItems = hasGeoOverflow && !homeGeoListExpanded
        ? displayedGeoItems.slice(0, HOME_GEO_COLLAPSED_LIMIT)
        : displayedGeoItems;

    const geoItemsMarkup = visibleGeoItems.map((item) => {
        const width = maxGeoCount > 0 ? Math.max(8, Math.round(item.count / maxGeoCount * 100)) : 0;
        const primary = homeGeoDistributionMode === 'province'
            ? (item.provinceName || '未知地点')
            : formatHomeGeoCityLabel(item);
        const samplePhoto = getStablePhotoSample(item.photos);
        const thumbSrc = samplePhoto ? getPhotoThumbSrc(samplePhoto) || FALLBACK_IMAGE_URL : FALLBACK_IMAGE_URL;
        return `
            <div class="home-geo-item">
                <div class="home-geo-item__head">
                    <div class="home-geo-item__lead">
                        <img class="home-geo-item__thumb" src="${escapeHtml(thumbSrc)}" alt="${escapeHtml(primary)}">
                        <div class="home-geo-item__title">${escapeHtml(primary)}</div>
                    </div>
                    <div class="home-geo-item__count">${item.count}</div>
                </div>
                <div class="home-geo-item__bar"><span style="width:${width}%"></span></div>
            </div>`;
    }).join('');

    geoListEl.innerHTML = hasGeoOverflow && !homeGeoListExpanded
        ? `
            <div class="home-geo-list__wrapper is-collapsed">
                <div class="home-geo-list__items">${geoItemsMarkup}</div>
                <div class="home-geo-expand-overlay">
                    <button class="journey-expand-btn home-geo-expand-btn" type="button">展开 (${displayedGeoItems.length}项)</button>
                </div>
            </div>`
        : `<div class="home-geo-list__items">${geoItemsMarkup}</div>`;

    geoListEl.querySelector('.home-geo-expand-btn')?.addEventListener('click', () => {
        homeGeoListExpanded = true;
        renderHomeDashboard(photoList);
    });

    renderHomeAnniversary(photoList);
}

function buildHomeAnniversaryGroups(photoList, monthDay) {
    const normalizedMonthDay = normalizeHomeAnniversaryMonthDay(monthDay);
    if (!normalizedMonthDay) return [];

    const groups = new Map();
    (Array.isArray(photoList) ? photoList : []).forEach((photo) => {
        const timestamp = Number(photo?.timestamp) || 0;
        if (!timestamp) return;
        const date = new Date(timestamp * 1000);
        const currentMonthDay = `${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
        if (currentMonthDay !== normalizedMonthDay) return;

        const year = String(date.getFullYear());
        const existing = groups.get(year) || [];
        existing.push(photo);
        groups.set(year, existing);
    });

    return Array.from(groups.entries())
        .sort((a, b) => Number(b[0]) - Number(a[0]))
        .map(([year, items]) => ({
            year,
            items: items.sort((a, b) => (Number(a.timestamp) || 0) - (Number(b.timestamp) || 0)),
        }));
}

function buildHomeAnniversaryChips(groups, monthDay) {
    const chips = [];
    const todayMonthDay = getDefaultHomeAnniversaryMonthDay();
    if (todayMonthDay !== monthDay) {
        chips.push({ value: todayMonthDay, label: '返回今天', active: false });
    }

    return chips;
}

function getNearestHomeAnniversaryMonthDayWithPhotos(photoList, monthDay, direction) {
    const normalizedMonthDay = normalizeHomeAnniversaryMonthDay(monthDay);
    const step = direction < 0 ? -1 : 1;
    if (!normalizedMonthDay) return '';

    let candidate = normalizedMonthDay;
    for (let index = 0; index < 366; index += 1) {
        candidate = shiftHomeAnniversaryMonthDay(candidate, step);
        if (candidate === normalizedMonthDay) break;
        if (buildHomeAnniversaryGroups(photoList, candidate).length) {
            return candidate;
        }
    }

    return '';
}

function buildHomeAnniversaryNavigationChips(photoList, monthDay) {
    const chips = [];
    const previousMonthDay = getNearestHomeAnniversaryMonthDayWithPhotos(photoList, monthDay, -1);
    const nextMonthDay = getNearestHomeAnniversaryMonthDayWithPhotos(photoList, monthDay, 1);

    [
        { value: previousMonthDay, label: previousMonthDay ? `◀ ${formatMonthDayLabel(previousMonthDay)}` : '' },
        { value: nextMonthDay, label: nextMonthDay ? `${formatMonthDayLabel(nextMonthDay)} ▶` : '' },
    ].forEach((chip) => {
        if (chip.value && chip.value !== monthDay && !chips.some(item => item.value === chip.value)) {
            chips.push({
                value: chip.value,
                label: chip.label,
                active: false,
            });
        }
    });

    return chips;
}

function renderHomeAnniversary(photoList = photos) {
    const inputEl = document.getElementById('home-anniversary-date-input');
    const metaEl = document.getElementById('home-anniversary-meta');
    const chipRowEl = document.getElementById('home-anniversary-chip-row');
    const prevNavEl = document.getElementById('home-anniversary-nav-prev');
    const nextNavEl = document.getElementById('home-anniversary-nav-next');
    const groupsEl = document.getElementById('home-anniversary-groups');
    if (!inputEl || !metaEl || !chipRowEl || !prevNavEl || !nextNavEl || !groupsEl) return;

    const monthDay = normalizeHomeAnniversaryMonthDay(homeAnniversaryState.monthDay) || getDefaultHomeAnniversaryMonthDay();
    homeAnniversaryState.monthDay = monthDay;
    inputEl.value = formatMonthDayInputDisplayValue(monthDay);

    const groups = buildHomeAnniversaryGroups(photoList, monthDay);
    const totalPhotos = groups.reduce((sum, group) => sum + group.items.length, 0);
    metaEl.textContent = groups.length
        ? `${formatMonthDayLabel(monthDay)} · ${groups.length} 年 · ${totalPhotos} 张照片`
        : `${formatMonthDayLabel(monthDay)} · 暂无照片`;

    const navigationChips = buildHomeAnniversaryNavigationChips(photoList, monthDay);
    const chips = buildHomeAnniversaryChips(groups, monthDay);
    const previousChip = navigationChips[0] || null;
    const nextChip = navigationChips[1] || null;

    prevNavEl.innerHTML = previousChip
        ? `<button class="home-anniversary-chip home-anniversary-chip--nav" type="button" data-month-day="${previousChip.value}">${escapeHtml(previousChip.label)}</button>`
        : '';
    nextNavEl.innerHTML = nextChip
        ? `<button class="home-anniversary-chip home-anniversary-chip--nav" type="button" data-month-day="${nextChip.value}">${escapeHtml(nextChip.label)}</button>`
        : '';

    [prevNavEl, nextNavEl].forEach((container) => {
        const button = container.querySelector('.home-anniversary-chip--nav');
        if (!button) return;
        button.addEventListener('click', () => {
            homeAnniversaryState.monthDay = button.dataset.monthDay || getDefaultHomeAnniversaryMonthDay();
            renderHomeAnniversary(photoList);
        });
    });

    chipRowEl.innerHTML = chips.map((chip) => `
        <button class="home-anniversary-chip${chip.active ? ' is-active' : ''}" type="button" data-month-day="${chip.value}">${escapeHtml(chip.label)}</button>
    `).join('');

    chipRowEl.querySelectorAll('.home-anniversary-chip').forEach((button) => {
        button.addEventListener('click', () => {
            homeAnniversaryState.monthDay = button.dataset.monthDay || getDefaultHomeAnniversaryMonthDay();
            renderHomeAnniversary(photoList);
        });
    });

    if (!groups.length) {
        groupsEl.innerHTML = '<div class="home-empty-state home-empty-state--anniversary">这个日期在当前相册中还没有留下印记，去看看其他日期吧。</div>';
        return;
    }

    groupsEl.innerHTML = '';
    groups.forEach((group) => {
        const anniversaryGroupId = createPhotoCollectionGroupId(`anniversary-${monthDay}-${group.year}`, group.items);
        const section = document.createElement('section');
        section.className = 'home-anniversary-group';

        const header = document.createElement('div');
        header.className = 'home-anniversary-group__head';
        header.innerHTML = `
            <div>
                <div class="home-anniversary-group__year">${group.year}</div>
                <div class="home-anniversary-group__meta">${formatMonthDayLabel(monthDay)} · 共 ${group.items.length} 张</div>
            </div>`;

        const rail = document.createElement('div');
        rail.className = 'home-anniversary-rail';

        const previewWrapper = document.createElement('div');
        previewWrapper.className = 'home-anniversary-preview-wrapper';

        const preview = document.createElement('div');
        preview.className = 'home-anniversary-preview';

        const containerWidth = groupsEl.clientWidth || groupsEl.offsetWidth || 0;
        const groupHorizontalPadding = 32;
        const usableWidth = Math.max(
            HOME_ANNIVERSARY_PREVIEW_SIZE,
            containerWidth - groupHorizontalPadding
        );
        const perRow = Math.max(
            1,
            Math.floor((usableWidth + HOME_ANNIVERSARY_PREVIEW_GAP) / (HOME_ANNIVERSARY_PREVIEW_SIZE + HOME_ANNIVERSARY_PREVIEW_GAP))
        );
        const maxVisible = perRow * HOME_ANNIVERSARY_PREVIEW_ROWS;
        const hasMore = group.items.length > maxVisible;
        const visibleItems = hasMore ? group.items.slice(0, maxVisible) : group.items;
        const visibleRows = hasMore
            ? HOME_ANNIVERSARY_PREVIEW_ROWS
            : Math.max(1, Math.ceil(visibleItems.length / perRow));
        const previewHeight = (visibleRows * HOME_ANNIVERSARY_PREVIEW_SIZE)
            + ((visibleRows - 1) * HOME_ANNIVERSARY_PREVIEW_GAP);

        previewWrapper.style.height = `${previewHeight}px`;
        preview.style.maxHeight = `${previewHeight}px`;

        visibleItems.forEach((photo, index) => {
            const card = document.createElement('button');
            card.type = 'button';
            card.className = 'home-anniversary-photo';
            card.title = `${formatPhotoDateTime(photo)} ${formatPhotoFileName(photo)}`;
            card.addEventListener('click', () => {
                openPhotoSwipeCollection(group.items, index, { groupId: anniversaryGroupId });
            });

            const image = document.createElement('img');
            image.className = 'home-anniversary-photo__image';
            bindFallbackImage(image, photo);
            image.src = getPhotoThumbSrc(photo) || FALLBACK_IMAGE_URL;
            image.alt = formatPhotoFileName(photo);
            card.appendChild(image);
            preview.appendChild(card);
        });

        previewWrapper.appendChild(preview);

        if (hasMore) {
            const overlay = document.createElement('div');
            overlay.className = 'home-anniversary-expand-overlay';

            const expandBtn = document.createElement('button');
            expandBtn.className = 'journey-expand-btn';
            expandBtn.textContent = `查看 (${group.items.length}张)`;
            expandBtn.addEventListener('click', () => {
                openPhotoSwipeCollection(group.items, 0, { groupId: anniversaryGroupId });
            });

            overlay.appendChild(expandBtn);
            previewWrapper.appendChild(overlay);
        }

        rail.appendChild(previewWrapper);

        section.appendChild(header);
        section.appendChild(rail);
        groupsEl.appendChild(section);
    });
}

function initHomeAnniversaryControls() {
    if (homeAnniversaryState.initialized) return;

    const inputEl = document.getElementById('home-anniversary-date-input');
    if (!inputEl) return;

    homeAnniversaryState.monthDay = normalizeHomeAnniversaryMonthDay(homeAnniversaryState.monthDay) || getDefaultHomeAnniversaryMonthDay();
    inputEl.value = formatMonthDayInputDisplayValue(homeAnniversaryState.monthDay);

    inputEl.addEventListener('input', () => {
        const nextMonthDay = normalizeHomeAnniversaryMonthDay(inputEl.value);
        if (!nextMonthDay) return;
        homeAnniversaryState.monthDay = nextMonthDay;
        renderHomeAnniversary(getFilteredPhotos());
    });

    inputEl.addEventListener('blur', () => {
        inputEl.value = formatMonthDayInputDisplayValue(homeAnniversaryState.monthDay);
    });

    homeAnniversaryState.initialized = true;
}

function getDeviceFilterOptionDetail(device) {
    const fullLabel = String(device || '').trim() || '未知设备';
    const photo = photos.find(item => getPhotoDeviceName(item) === device);
    return {
        make: String(photo?.exif?.make || '').trim(),
        model: String(photo?.exif?.model || '').trim(),
        fullLabel,
    };
}

function getDeviceMakeColorToken(make) {
    const normalized = String(make || '').trim().toLowerCase();
    if (!normalized) return 'slate';

    const presetMap = {
        apple: 'graphite',
        iphone: 'graphite',
        sony: 'indigo',
        canon: 'crimson',
        nikon: 'amber',
        fujifilm: 'emerald',
        fuji: 'emerald',
        leica: 'scarlet',
        hasselblad: 'violet',
        dji: 'cyan',
        gopro: 'sky',
        olympus: 'blue',
        om: 'blue',
        panasonic: 'teal',
        lumix: 'teal',
        pentax: 'plum',
        ricoh: 'plum',
        xiaomi: 'orange',
        redmi: 'orange',
        huawei: 'rose',
        honor: 'azure',
        samsung: 'cobalt',
        vivo: 'violet',
        oppo: 'green',
        oneplus: 'red',
        google: 'mint',
    };

    return presetMap[normalized] || 'slate';
}

function getAvailableDeviceOptions() {
    return Array.from(new Set(photos.map(getPhotoDeviceName).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'zh-CN'));
}

function getDeviceFilterSummaryText() {
    const total = getAvailableDeviceOptions().length;
    const selected = timeFilterState.devices || [];
    if (selected.length === 0) return `全部设备（${total}台）`;
    if (selected.length === 1) return selected[0];
    return `已选 ${selected.length} 个设备`;
}

function isAllDevicesSelected() {
    const options = getAvailableDeviceOptions();
    if (options.length === 0) return false;
    return options.every(device => (timeFilterState.devices || []).includes(device));
}

function syncTimeFilterDeviceOptions() {
    const optionsHost = document.getElementById('time-filter-devices-options');
    const summary = document.getElementById('time-filter-devices-summary');
    const selectAllButton = document.getElementById('time-filter-devices-select-all');
    if (!optionsHost || !summary) return;

    const selectedValues = new Set(timeFilterState.devices || []);
    const options = getAvailableDeviceOptions();
    optionsHost.replaceChildren();
    summary.textContent = getDeviceFilterSummaryText();
    if (selectAllButton) {
        selectAllButton.textContent = isAllDevicesSelected() ? '全不选' : '全选';
        selectAllButton.disabled = options.length === 0;
    }

    if (options.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'time-filter-devices__option-text';
        empty.textContent = '没有可用设备';
        optionsHost.appendChild(empty);
        return;
    }

    options.forEach(device => {
        const detail = getDeviceFilterOptionDetail(device);
        const label = document.createElement('label');
        label.className = 'time-filter-devices__option';

        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.value = device;
        checkbox.checked = selectedValues.has(device);

        const text = document.createElement('span');
        text.className = 'time-filter-devices__option-text';
        text.title = detail.fullLabel;

        if (detail.make) {
            const makePill = document.createElement('span');
            makePill.className = 'time-filter-devices__make-pill';
            makePill.dataset.makeColor = getDeviceMakeColorToken(detail.make);
            makePill.textContent = detail.make;
            text.appendChild(makePill);
        }

        const modelText = document.createElement('span');
        modelText.className = 'time-filter-devices__model-text';
        modelText.textContent = detail.model || detail.fullLabel;
        text.appendChild(modelText);

        label.append(checkbox, text);
        optionsHost.appendChild(label);
    });
}

function getDeviceFilterPanelElements() {
    const root = document.getElementById('time-filter-devices');
    const panel = root?.querySelector('.time-filter-devices__panel') || document.getElementById('time-filter-devices-panel-portal');
    return { root, panel };
}

function mountDeviceFilterPanel() {
    const { root, panel } = getDeviceFilterPanelElements();
    if (!root || !panel || panel.dataset.portalMounted === 'true') return;
    panel.id = 'time-filter-devices-panel-portal';
    panel.dataset.portalMounted = 'true';
    document.body.appendChild(panel);
}

function unmountDeviceFilterPanel() {
    const { root, panel } = getDeviceFilterPanelElements();
    if (!root || !panel || panel.dataset.portalMounted !== 'true') return;
    root.appendChild(panel);
    panel.dataset.portalMounted = 'false';
    panel.style.top = '';
    panel.style.left = '';
    panel.style.width = '';
}

function positionDeviceFilterPanel() {
    const { root, panel } = getDeviceFilterPanelElements();
    if (!root || !panel) return;

    if (window.innerWidth <= 720) {
        unmountDeviceFilterPanel();
        return;
    }

    mountDeviceFilterPanel();
    const rect = root.getBoundingClientRect();
    panel.style.top = `${rect.bottom + 1}px`;
    panel.style.left = `${rect.left}px`;
    panel.style.width = `${rect.width}px`;
}

function formatPhotoLens(photo) {
    return String(photo?.exif?.lensModel || '').trim();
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

function hasDisplayValue(value) {
    return value != null && String(value).trim() !== '';
}

function getPhotoMetadataSummary(photo, options = {}) {
    const compact = options.compact === true;
    return [
        compact ? formatPhotoDate(photo) : formatPhotoDateTime(photo),
        formatPhotoSize(photo),
        compact ? formatPhotoGeoTagCompact(photo) : formatPhotoGeoTag(photo),
    ];
}

function getPhotoMetadataDetails(photo) {
    const meta = photo?.exif || {};
    const specs = [formatPhotoMegapixels(photo), formatPhotoSize(photo), formatPhotoFileSize(photo)].filter(Boolean).join(' · ');
    const exposureItems = [
        meta.iso ? `ISO ${meta.iso}` : '',
        formatFocalLength(meta.focalLengthIn35mm || meta.focalLength),
        formatExposureBias(meta.exposureCompensation),
        formatFNumber(meta.fNumber),
        formatExposureTime(meta.exposureTime),
    ].filter(Boolean);
    const rows = [
        ['文件', formatPhotoFileName(photo)],
        ['时间', formatPhotoDateTime(photo)],
        ['位置', photo?.lat != null && photo?.lon != null ? formatPhotoGeoTag(photo) : ''],
        ['路径', formatPhotoPath(photo)],
        ['软件', meta.software || ''],
    ].filter(([, value]) => hasDisplayValue(value));

    return {
        title: formatPhotoDevice(photo),
        format: formatPhotoMime(photo),
        subtitle: formatPhotoLens(photo),
        specs,
        exposureItems,
        rows,
    };
}

function createMetadataCard(photo, mode = 'preview', options = {}) {
    const card = document.createElement('div');
    card.className = `photo-metadata-card is-${mode}`;
    const compactSummary = mode === 'preview' && options.compactSummary === true;
    const gridPreviewDensity = mode === 'preview' ? options.gridPreviewDensity || '' : '';

    if (mode === 'preview') {
        const summary = document.createElement('div');
        summary.className = 'photo-metadata-card__summary';
        let summaryItems;

        if (gridPreviewDensity === 'default') {
            summaryItems = [
                formatPhotoDateTime(photo),
                formatPhotoSize(photo),
                formatPhotoGeoTag(photo),
            ];
        } else if (gridPreviewDensity === 'narrow') {
            summaryItems = [
                formatPhotoDateTime(photo),
                formatPhotoSize(photo),
                formatPhotoGeoTagCompact(photo),
            ];
        } else if (gridPreviewDensity === 'extra-narrow') {
            summaryItems = [
                formatPhotoDate(photo),
                formatPhotoSize(photo),
                '',
            ];
        } else {
            summaryItems = getPhotoMetadataSummary(photo, { compact: compactSummary });
        }

        summaryItems.forEach(text => {
            const item = document.createElement('span');
            item.className = 'photo-metadata-card__chip';
            item.textContent = text;
            summary.appendChild(item);
        });

        card.appendChild(summary);
    }

    if (mode === 'detail') {
        const detail = getPhotoMetadataDetails(photo);

        const hero = document.createElement('div');
        hero.className = 'photo-metadata-card__hero';

        const heroMain = document.createElement('div');
        heroMain.className = 'photo-metadata-card__hero-main';

        const title = document.createElement('div');
        title.className = 'photo-metadata-card__title';
        title.textContent = detail.title;
        heroMain.appendChild(title);

        if (detail.format) {
            const formatPill = document.createElement('div');
            formatPill.className = 'photo-metadata-card__format-pill';
            formatPill.textContent = detail.format;
            hero.appendChild(formatPill);
        }

        if (detail.subtitle) {
            const subtitle = document.createElement('div');
            subtitle.className = 'photo-metadata-card__subtitle';
            subtitle.textContent = detail.subtitle;
            heroMain.appendChild(subtitle);
        }

        if (detail.specs) {
            const specs = document.createElement('div');
            specs.className = 'photo-metadata-card__specs';
            specs.textContent = detail.specs;
            heroMain.appendChild(specs);
        }

        hero.prepend(heroMain);
        card.appendChild(hero);

        const detailList = document.createElement('div');
        detailList.className = 'photo-metadata-card__details';
        detail.rows.forEach(([label, value]) => {
            const row = document.createElement('div');
            row.className = 'photo-metadata-card__row';

            const labelEl = document.createElement('span');
            labelEl.className = 'photo-metadata-card__label';
            labelEl.textContent = label;

            const valueEl = document.createElement('span');
            valueEl.className = 'photo-metadata-card__value';
            valueEl.textContent = value;

            row.append(labelEl, valueEl);
            detailList.appendChild(row);
        });
        card.appendChild(detailList);

        if (detail.exposureItems.length) {
            const strip = document.createElement('div');
            strip.className = 'photo-metadata-card__strip';
            detail.exposureItems.forEach(text => {
                const item = document.createElement('div');
                item.className = 'photo-metadata-card__strip-item';
                if (/^f\d/i.test(text)) {
                    const italic = document.createElement('i');
                    italic.textContent = 'f';
                    item.appendChild(italic);
                    item.append(` ${text.slice(1)}`);
                } else {
                    item.textContent = text;
                }
                strip.appendChild(item);
            });
            card.appendChild(strip);
        }
    }

    return card;
}

function renderMetadataOverlay(host, photo, options = {}) {
    if (!host || !photo) return null;
    const mode = options.mode === 'detail' ? 'detail' : 'preview';
    const card = createMetadataCard(photo, mode, {
        compactSummary: options.compactSummary === true,
        gridPreviewDensity: options.gridPreviewDensity
    });
    card.dataset.mode = mode;

    if (options.variant === 'grid-preview' && mode === 'preview') {
        card.classList.add('photo-metadata-card--grid-preview');
    }

    if (options.animate === true) {
        const previousCard = host.querySelector('.photo-metadata-card:not(.is-leaving)') || host.querySelector('.photo-metadata-card');

        Array.from(host.children).forEach(item => {
            if (item !== previousCard) {
                item.remove();
            }
        });

        if (previousCard) {
            previousCard.classList.remove('is-entering');
            previousCard.classList.add('is-leaving');
        }

        card.classList.add('is-entering');
        host.appendChild(card);

        requestAnimationFrame(() => {
            card.classList.remove('is-entering');
        });

        if (previousCard) {
            const cleanup = () => {
                previousCard.removeEventListener('animationend', cleanup);
                if (previousCard.parentNode === host) {
                    previousCard.remove();
                }
            };
            previousCard.addEventListener('animationend', cleanup, { once: true });
        }

        return card;
    }

    host.replaceChildren(card);
    return card;
}

function setMetadataOverlayMode(host, photo, expanded) {
    if (!host || !photo) return;
    const currentMode = host.firstElementChild?.dataset.mode;
    const nextMode = expanded ? 'detail' : 'preview';
    if (currentMode === nextMode) return;
    renderMetadataOverlay(host, photo, { mode: nextMode, animate: true });
}

function clearMetadataOverlayExpandedTimer() {
    if (!metadataOverlayState.viewerExpandedTimer) return;
    clearTimeout(metadataOverlayState.viewerExpandedTimer);
    metadataOverlayState.viewerExpandedTimer = null;
}

function setMetadataOverlayExpandedPinned(pinned, options = {}) {
    const nextPinned = pinned === true;
    clearMetadataOverlayExpandedTimer();
    metadataOverlayState.viewerExpandedPinned = nextPinned;

    if (!nextPinned) {
        return;
    }

    if (options.deferTimer === true) {
        return;
    }

    const durationMs = Math.max(0, Number(options.durationMs) || METADATA_OVERLAY_MIN_EXPANDED_MS);
    metadataOverlayState.viewerExpandedTimer = window.setTimeout(() => {
        metadataOverlayState.viewerExpandedTimer = null;
        metadataOverlayState.viewerExpandedPinned = false;
        if (options.collapseWhenExpired !== false && metadataOverlayState.viewerHovered !== true) {
            const host = document.querySelector('.pswp__metadata-host');
            const photo = host ? findCurrentPhotoSwipePhoto() : null;
            if (host && photo) {
                metadataOverlayState.viewerMode = 'preview';
                setMetadataOverlayMode(host, photo, false);
            }
        }
    }, durationMs);
}

function shouldKeepMetadataOverlayExpanded() {
    return metadataOverlayState.viewerHovered === true || metadataOverlayState.viewerExpandedPinned === true;
}

function findCurrentPhotoSwipePhoto() {
    const pswp = metadataOverlayState.activePswp;
    return pswp?.currSlide?.data?.element?._photoData || null;
}

function doesGridPreviewSummaryConflict(card) {
    const summary = card?.querySelector('.photo-metadata-card__summary');
    const chips = summary ? Array.from(summary.querySelectorAll('.photo-metadata-card__chip')) : [];
    if (!summary || chips.length < 3) return false;

    const visibleChips = chips.filter((chip) => {
        const style = window.getComputedStyle(chip);
        return style.display !== 'none' && style.visibility !== 'hidden';
    });

    if (visibleChips.length <= 1) return false;

    const summaryRect = summary.getBoundingClientRect();
    const firstRect = visibleChips[0].getBoundingClientRect();
    const lastRect = visibleChips[visibleChips.length - 1].getBoundingClientRect();
    const horizontalGap = lastRect.left - firstRect.right;
    const overflowed = visibleChips.some((chip) => chip.scrollWidth - chip.clientWidth > 1);
    const wrapped = visibleChips.some((chip) => chip.getBoundingClientRect().top - summaryRect.top > 2);

    return overflowed || wrapped || horizontalGap < 8;
}

function resolveGridPreviewDensity(link, overlay, photo, compactSummary) {
    const densities = ['default', 'narrow', 'extra-narrow'];

    for (const density of densities) {
        renderMetadataOverlay(overlay, photo, {
            mode: 'preview',
            compactSummary,
            variant: 'grid-preview',
            gridPreviewDensity: density
        });

        link.classList.toggle('is-narrow', density === 'narrow');
        link.classList.toggle('is-extra-narrow', density === 'extra-narrow');

        const card = overlay.querySelector('.photo-metadata-card--grid-preview');
        if (!doesGridPreviewSummaryConflict(card)) {
            return density;
        }
    }

    return 'extra-narrow';
}

function attachGridMetadataOverlay(link, photo, key) {
    if (!link || !photo) return;
    const isPortrait = Number(photo.height || 0) > Number(photo.width || 0);
    link.classList.toggle('is-portrait', isPortrait);

    const overlay = document.createElement('div');
    overlay.className = 'photo-metadata-overlay';
    link.appendChild(overlay);

    const sync = () => {
        const isPreview = metadataOverlayState.previewKey === key;
        link.classList.toggle('has-metadata-overlay', isPreview);
        if (!isPreview) {
            overlay.replaceChildren();
            return;
        }
        resolveGridPreviewDensity(link, overlay, photo, isPortrait);
    };

    link.addEventListener('mouseenter', () => {
        metadataOverlayState.previewKey = key;
        sync();
    });
    link.addEventListener('mouseleave', () => {
        if (metadataOverlayState.previewKey === key) {
            metadataOverlayState.previewKey = '';
        }
        sync();
    });
    link.addEventListener('focus', () => {
        metadataOverlayState.previewKey = key;
        sync();
    });
    link.addEventListener('blur', () => {
        if (metadataOverlayState.previewKey === key) {
            metadataOverlayState.previewKey = '';
        }
        sync();
    });

    link._syncMetadataOverlay = sync;
    sync();
}

function createPhotoSwipeLink(photo, options = {}) {
    const link = document.createElement('a');
    link.href = getPhotoFullSrc(photo) || FALLBACK_IMAGE_URL;
    link.className = 'pswp-link';
    link.setAttribute('data-pswp-width', photo?.width || 800);
    link.setAttribute('data-pswp-height', photo?.height || 800);
    link.target = options.target || '_blank';
    if (options.groupId) {
        link.dataset.pswpGroupId = String(options.groupId);
    }
    link._photoData = photo;
    bindFallbackLink(link, photo);
    return link;
}

let photoSwipeCollectionLightbox = null;

function createPhotoCollectionGroupId(prefix, collection) {
    if (!Array.isArray(collection) || collection.length === 0) return `${prefix}-empty`;
    const ids = collection
        .map(photo => photo?.id || photo?._fileEntry?.path || photo?.raw || '')
        .filter(Boolean);
    const firstId = ids[0] || 'first';
    const lastId = ids[ids.length - 1] || firstId;
    return `${prefix}-${ids.length}-${firstId}__${lastId}`;
}

function buildPhotoSwipeItem(photo, options = {}) {
    const element = createPhotoSwipeLink(photo, options);
    return {
        src: element.href,
        width: Number(photo?.width) || 800,
        height: Number(photo?.height) || 800,
        element,
    };
}

function openPhotoSwipeCollection(collection, startIndex = 0, options = {}) {
    if (!photoSwipeCollectionLightbox || !Array.isArray(collection) || collection.length === 0) return;

    setGlobalStatus('processing', '照片分组正在加载...', { immediate: true });

    try {
        const groupId = String(options.groupId || createPhotoCollectionGroupId('collection', collection));
        const dataSource = collection.map(photo => buildPhotoSwipeItem(photo, { groupId }));
        const safeIndex = Math.max(0, Math.min(startIndex, dataSource.length - 1));
        photoSwipeCollectionLightbox.loadAndOpen(safeIndex, dataSource);
        requestAnimationFrame(() => {
            setGlobalStatus('idle', '就绪', { immediate: true });
        });
    } catch (error) {
        setGlobalStatus('error', '照片分组加载失败', { immediate: true });
        throw error;
    }
}

function bindPhotoSwipeSharedEvents(lightbox) {
    if (!lightbox) return;

    const bindWheelNavigation = (pswp) => {
        const container = pswp?.scrollWrap || pswp?.element;
        const host = pswp?.element?.querySelector('.pswp__metadata-host');
        if (!container || container._wheelNavigationBound) return;

        let wheelLock = false;
        const onWheel = (event) => {
            if (!pswp || pswp.options?.indexIndicatorSep === undefined) return;
            if (Math.abs(event.deltaY) < Math.abs(event.deltaX)) return;
            if (Math.abs(event.deltaY) < 12) return;

            event.preventDefault();
            if (wheelLock) return;
            wheelLock = true;

            if (event.deltaY > 0) {
                pswp.next();
            } else {
                pswp.prev();
            }

            window.setTimeout(() => {
                wheelLock = false;
            }, 160);
        };

        container.addEventListener('wheel', onWheel, { passive: false });
        host?.addEventListener('wheel', onWheel, { passive: false });
        container._wheelNavigationBound = onWheel;
        if (host) {
            host._wheelNavigationBound = onWheel;
        }
    };

    const unbindWheelNavigation = (pswp) => {
        const container = pswp?.scrollWrap || pswp?.element;
        const host = pswp?.element?.querySelector('.pswp__metadata-host');
        const handler = container?._wheelNavigationBound;
        if (!container || !handler) return;
        container.removeEventListener('wheel', handler);
        delete container._wheelNavigationBound;
        host?.removeEventListener('wheel', handler);
        if (host?._wheelNavigationBound) {
            delete host._wheelNavigationBound;
        }
    };

    lightbox.on('uiRegister', () => {
        lightbox.pswp.ui.registerElement({
            name: 'photo-metadata',
            order: 9,
            isButton: false,
            appendTo: 'root',
            html: '<div class="photo-metadata-card-host pswp__metadata-host"></div>'
        });
    });

    lightbox.on('change', () => {
        const pswp = lightbox.pswp;
        metadataOverlayState.activePswp = pswp || null;
        const slide = pswp?.currSlide;
        const photo = slide?.data?.element?._photoData;
        const host = pswp?.element?.querySelector('.pswp__metadata-host');
        if (!host || !photo) return;
        metadataOverlayState.viewerKey = photo.id || formatPhotoPath(photo);
        const shouldExpand = shouldKeepMetadataOverlayExpanded();
        metadataOverlayState.viewerMode = shouldExpand ? 'detail' : 'preview';
        renderMetadataOverlay(host, photo, { mode: shouldExpand ? 'detail' : 'preview' });
    });

    lightbox.on('afterInit', () => {
        const pswp = lightbox.pswp;
        metadataOverlayState.activePswp = pswp || null;
        const host = pswp?.element?.querySelector('.pswp__metadata-host');
        bindWheelNavigation(pswp);
        if (!host) return;
        host.addEventListener('mouseenter', () => {
            const slide = pswp?.currSlide;
            const photo = slide?.data?.element?._photoData;
            metadataOverlayState.viewerHovered = true;
            metadataOverlayState.viewerMode = 'detail';
            setMetadataOverlayExpandedPinned(true, { deferTimer: true });
            setMetadataOverlayMode(host, photo, true);
        });
        host.addEventListener('mouseleave', () => {
            const slide = pswp?.currSlide;
            const photo = slide?.data?.element?._photoData;
            metadataOverlayState.viewerHovered = false;
            metadataOverlayState.viewerMode = 'preview';
            metadataOverlayState.viewerExpandedPinned = false;
            clearMetadataOverlayExpandedTimer();
            setMetadataOverlayMode(host, photo, false);
        });
    });

    lightbox.on('close', () => {
        unbindWheelNavigation(lightbox.pswp);
        metadataOverlayState.activePswp = null;
        metadataOverlayState.viewerKey = '';
        metadataOverlayState.viewerMode = 'preview';
        metadataOverlayState.viewerHovered = false;
        metadataOverlayState.viewerExpandedPinned = false;
        clearMetadataOverlayExpandedTimer();
    });
}

function getPhotoSearchCorpus(photo) {
    const timestamp = Number(photo.timestamp) || 0;
    const date = timestamp > 0 ? new Date(timestamp * 1000) : null;
    const deviceName = getPhotoDeviceName(photo);
    const cityName = getPhotoCityName(photo);
    const format = formatPhotoMime(photo);
    const size = formatPhotoSize(photo);
    const megapixels = formatPhotoMegapixels(photo);
    const geoTag = formatPhotoGeoTag(photo);
    const compactGeoTag = formatPhotoGeoTagCompact(photo);
    const lens = formatPhotoLens(photo);
    const resolutionTokens = getPhotoResolutionTokens(photo);
    const dateTokens = date
        ? [
            date.toLocaleDateString('zh-CN'),
            date.toLocaleString('zh-CN'),
            date.toISOString().slice(0, 10),
            String(date.getFullYear()),
            `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`,
            `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`,
            `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()}`,
            `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`,
            `${date.getFullYear()}/${String(date.getMonth() + 1).padStart(2, '0')}/${String(date.getDate()).padStart(2, '0')}`,
            `${date.getFullYear()}年${String(date.getMonth() + 1).padStart(2, '0')}月${String(date.getDate()).padStart(2, '0')}日`,
        ]
        : [];

    const rawPath = typeof photo.raw === 'string' && !photo.raw.startsWith('blob:') ? photo.raw : '';

    return [
        rawPath,
        photo.id,
        photo._fileEntry?.path,
        photo._fileEntry?.name,
        deviceName,
        photo?.exif?.make,
        photo?.exif?.model,
        lens,
        cityName,
        geoTag,
        compactGeoTag,
        format,
        size,
        megapixels,
        ...resolutionTokens,
        ...dateTokens,
    ]
        .filter(Boolean)
        .map(normalizeSearchToken)
        .filter(Boolean)
        .join(' ');
}

function getFilteredPhotos() {
    const searchTerms = getSearchTerms(timeFilterState.searchText);
    const hasSearch = searchTerms.length > 0;
    const dateFromMs = timeFilterState.dateFrom ? new Date(`${timeFilterState.dateFrom}T00:00:00`).getTime() : null;
    const dateToMs = timeFilterState.dateTo ? new Date(`${timeFilterState.dateTo}T23:59:59`).getTime() : null;
    const selectedDevices = new Set(timeFilterState.devices || []);

    return photos.filter(photo => {
        const photoDateMs = Number(photo.timestamp) > 0 ? photo.timestamp * 1000 : null;
        if (dateFromMs != null && (photoDateMs == null || photoDateMs < dateFromMs)) {
            return false;
        }
        if (dateToMs != null && (photoDateMs == null || photoDateMs > dateToMs)) {
            return false;
        }

        if (timeFilterState.gpsMode === 'with-gps' && (photo.lat == null || photo.lon == null)) {
            return false;
        }
        if (timeFilterState.gpsMode === 'without-gps' && photo.lat != null && photo.lon != null) {
            return false;
        }

        if (selectedDevices.size > 0 && !selectedDevices.has(getPhotoDeviceName(photo))) {
            return false;
        }

        if (hasSearch) {
            const corpus = getPhotoSearchCorpus(photo);
            const matched = searchTerms.every(term => corpus.includes(term));
            if (!matched) {
                return false;
            }
        }

        return true;
    });
}

function getFilteredPhotoEntries() {
    const filteredPhotos = getFilteredPhotos();
    return filteredPhotos.map(photo => ({
        photo,
        originalIndex: photos.indexOf(photo),
    })).filter(entry => entry.originalIndex >= 0);
}
function formatDateInputDisplay(value) {
    if (!value) return '不限';
    const date = new Date(`${value}T00:00:00`);
    if (Number.isNaN(date.getTime())) return value;
    return date.toLocaleDateString('zh-CN');
}

function formatVisibleDateRangeLabel(startTimestamp, endTimestamp) {
    const startMs = Number(startTimestamp) * 1000;
    const endMs = Number(endTimestamp) * 1000;
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return '';

    const start = new Date(startMs);
    const end = new Date(endMs);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return '';

    const startYear = start.getFullYear();
    const startMonth = start.getMonth() + 1;
    const startDay = start.getDate();
    const endYear = end.getFullYear();
    const endMonth = end.getMonth() + 1;
    const endDay = end.getDate();

    if (startYear === endYear && startMonth === endMonth && startDay === endDay) {
        return `${startYear}年${startMonth}月${startDay}日`;
    }
    if (startYear === endYear && startMonth === endMonth) {
        return `${startYear}年${startMonth}月${startDay}日至${endDay}日`;
    }
    if (startYear === endYear) {
        return `${startYear}年${startMonth}月${startDay}日至${endMonth}月${endDay}日`;
    }
    return `${startYear}年${startMonth}月${startDay}日至${endYear}年${endMonth}月${endDay}日`;
}

function updateTimeFilterVisibleRangeLabel(text) {
    const label = document.getElementById('time-filter-visible-range');
    if (!label) return;
    const nextText = text || '';
    if (label.textContent === nextText) return;
    label.textContent = nextText;
}

function setTimeGridVisibleRangeCache(grid, boxes, filteredPhotos) {
    if (!grid) return;
    if (!Array.isArray(boxes) || !Array.isArray(filteredPhotos) || boxes.length !== filteredPhotos.length || boxes.length === 0) {
        grid._visibleRangeCache = null;
        return;
    }

    grid._visibleRangeCache = boxes.map((box, index) => {
        const top = Number(box?.top) || 0;
        const height = Number(box?.height) || 0;
        return {
            top,
            bottom: top + height,
            timestamp: Number(filteredPhotos[index]?.timestamp) || 0,
        };
    });
}

function getVisiblePhotoRangeLabel(viewTime, grid) {
    const items = Array.isArray(grid?._visibleRangeCache) ? grid._visibleRangeCache : null;
    if (!items?.length || !viewTime || !grid) return '';

    const viewportTop = viewTime.scrollTop;
    const viewportBottom = viewportTop + viewTime.clientHeight;
    let start = 0;
    let end = items.length - 1;
    let firstVisible = -1;
    while (start <= end) {
        const middle = Math.floor((start + end) / 2);
        if (items[middle].bottom > viewportTop) {
            firstVisible = middle;
            end = middle - 1;
        } else {
            start = middle + 1;
        }
    }

    if (firstVisible < 0) return '';

    let minTimestamp = 0;
    let maxTimestamp = 0;
    for (let index = firstVisible; index < items.length; index += 1) {
        const item = items[index];
        if (item.top >= viewportBottom) {
            break;
        }
        if (!Number.isFinite(item.timestamp) || item.timestamp <= 0) {
            continue;
        }
        if (!minTimestamp || item.timestamp < minTimestamp) {
            minTimestamp = item.timestamp;
        }
        if (!maxTimestamp || item.timestamp > maxTimestamp) {
            maxTimestamp = item.timestamp;
        }
    }

    if (!minTimestamp || !maxTimestamp) return '';
    return formatVisibleDateRangeLabel(minTimestamp, maxTimestamp);
}

function refreshTimeFilterVisibleRange() {
    const viewTime = document.getElementById('view-time');
    const grid = document.getElementById('photo-grid');
    updateTimeFilterVisibleRangeLabel(getVisiblePhotoRangeLabel(viewTime, grid));
}

function scheduleTimeFilterVisibleRangeRefresh() {
    const viewTime = document.getElementById('view-time');
    if (!viewTime || viewTime._timeFilterRangeFrame) return;
    viewTime._timeFilterRangeFrame = requestAnimationFrame(() => {
        viewTime._timeFilterRangeFrame = 0;
        refreshTimeFilterVisibleRange();
    });
}

function updateTimeFilterSummary(filteredPhotos) {
    const summary = document.getElementById('time-filter-summary');
    if (!summary) return;

    const parts = [`显示 ${filteredPhotos.length} / ${photos.length} 张`];
    if (timeFilterState.searchText.trim()) {
        parts.push(`关键词“${timeFilterState.searchText.trim()}”`);
    }
    if (timeFilterState.dateFrom || timeFilterState.dateTo) {
        parts.push(`${formatDateInputDisplay(timeFilterState.dateFrom)} 至 ${formatDateInputDisplay(timeFilterState.dateTo)}`);
    }
    if (timeFilterState.gpsMode === 'with-gps') {
        parts.push('仅有定位');
    } else if (timeFilterState.gpsMode === 'without-gps') {
        parts.push('仅无定位');
    }
    if ((timeFilterState.devices || []).length > 0) {
        const visibleDevices = timeFilterState.devices.slice(0, 3);
        const deviceSummary = timeFilterState.devices.length > 3
            ? `${visibleDevices.join('、')} 等`
            : visibleDevices.join('、');
        parts.push(`设备 ${deviceSummary}`);
    }

    summary.textContent = parts.join(' · ');
}

function syncTimeFilterControls() {
    const searchInput = document.getElementById('time-filter-search');
    const dateFromInput = document.getElementById('time-filter-date-from');
    const dateToInput = document.getElementById('time-filter-date-to');
    const gpsSelect = document.getElementById('time-filter-gps');
    const devicesRoot = document.getElementById('time-filter-devices');

    if (searchInput) searchInput.value = timeFilterState.searchText;
    if (dateFromInput) dateFromInput.value = timeFilterState.dateFrom;
    if (dateToInput) dateToInput.value = timeFilterState.dateTo;
    if (gpsSelect) gpsSelect.value = timeFilterState.gpsMode;
    if (devicesRoot) {
        syncTimeFilterDeviceOptions();
    }
}

function showTimeFilterEmptyState(grid) {
    grid.style.height = '';
    setTimeGridVisibleRangeCache(grid, null, null);
    updateTimeFilterVisibleRangeLabel('');
    grid.innerHTML = `
        <div class="time-filter-empty">
            <strong>没有符合条件的照片</strong>
            <div>调整关键词、日期范围或 GPS 条件后重试。</div>
        </div>`;
}

function getTimelineFixedTop() {
    return TIMELINE_FIXED_TOP;
}

function resetTimeline(timeline) {
    if (!timeline) return;
    timeline.style.display = 'none';
    timeline.classList.remove('is-visible');
    timeline.innerHTML = '';
}

function showTimeline(timeline) {
    if (!timeline) return;
    timeline.style.display = '';
    timeline.classList.add('is-visible');
}

function scheduleTimeViewRender() {
    requestAnimationFrame(() => {
        finalizeTimeViewRender();
        if (isDeviceFilterOpen()) {
            positionDeviceFilterPanel();
        }
    });
}

function isLocalProcessingComplete() {
    return isLocalMode && photos.length > 0 && photos.every(photo => photo._processed && photo.thumb);
}

function updateTimeFilterOffset() {
    const filterBar = document.getElementById('time-filter-bar');
    const navbar = document.querySelector('.navbar');
    const root = document.documentElement;
    if (!filterBar || !root) return;
    const filterRect = filterBar.getBoundingClientRect();
    const navbarRect = navbar?.getBoundingClientRect();
    const stackedBottom = Math.max(
        Math.ceil(filterRect.bottom),
        Math.ceil(navbarRect?.bottom || 0)
    );
    const offset = Math.max(72, stackedBottom + 8);
    root.style.setProperty('--time-filter-offset', `${offset}px`);
}

function getTimeFilterOpacity(collapsed, interactive = false) {
    if (!collapsed) return '1';
    return interactive ? '0.8' : '0.5';
}

function setTimeFilterCollapsed(filterBar, toggleButton, collapsed) {
    const nextCollapsed = collapsed === true;
    if (timeFilterManualCollapsed === nextCollapsed && filterBar?.classList.contains('is-collapsed') === nextCollapsed) {
        return;
    }
    timeFilterManualCollapsed = nextCollapsed;
    applyTimeFilterState(filterBar, toggleButton, { collapsed: nextCollapsed });
}

function applyTimeFilterState(filterBar, toggleButton, options = {}) {
    if (!filterBar || !toggleButton) return;

    const collapsed = options.collapsed === true;
    const opacity = options.opacity ?? getTimeFilterOpacity(collapsed);
    const hoverOpacity = options.hoverOpacity ?? getTimeFilterOpacity(collapsed, true);
    const changed = filterBar.classList.contains('is-collapsed') !== collapsed;
    filterBar.classList.toggle('is-collapsed', collapsed);
    toggleButton.setAttribute('aria-expanded', String(!collapsed));

    const root = document.documentElement;
    if (root && root.style.getPropertyValue('--time-filter-opacity') !== opacity) {
        root.style.setProperty('--time-filter-opacity', opacity);
    }
    if (root && root.style.getPropertyValue('--time-filter-hover-opacity') !== hoverOpacity) {
        root.style.setProperty('--time-filter-hover-opacity', hoverOpacity);
    }

    if (changed) {
        requestAnimationFrame(updateTimeFilterOffset);
    }
}

let timeFilterManualCollapsed = false;
let deviceFilterCloseTimer = null;

function setDeviceFilterOpen(open) {
    const { root } = getDeviceFilterPanelElements();
    if (!root) return;
    root.classList.toggle('is-open', open === true);
    if (open) {
        syncTimeFilterDeviceOptions();
        positionDeviceFilterPanel();
        return;
    }
    unmountDeviceFilterPanel();
}

function cancelDeviceFilterClose() {
    if (!deviceFilterCloseTimer) return;
    clearTimeout(deviceFilterCloseTimer);
    deviceFilterCloseTimer = null;
}

function scheduleDeviceFilterClose() {
    cancelDeviceFilterClose();
    deviceFilterCloseTimer = setTimeout(() => {
        deviceFilterCloseTimer = null;
        setDeviceFilterOpen(false);
    }, 120);
}

function bindDeviceFilterHoverState(root, panel) {
    [root, panel].filter(Boolean).forEach((element) => {
        element.addEventListener('mouseenter', cancelDeviceFilterClose);
        element.addEventListener('mouseleave', scheduleDeviceFilterClose);
    });
}

function isDeviceFilterOpen() {
    return document.getElementById('time-filter-devices')?.classList.contains('is-open') === true;
}

function bindTimeViewScrollEffects() {
    const viewTime = document.getElementById('view-time');
    const filterBar = document.getElementById('time-filter-bar');
    const toggleButton = document.getElementById('time-filter-toggle');
    if (!viewTime || viewTime.dataset.filterScrollBound === 'true') {
        updateTimeFilterOffset();
        return;
    }

    let lastScrollTop = viewTime.scrollTop || 0;
    const scrollDeltaThreshold = 300;
    const handleScroll = () => {
        scheduleTimeFilterVisibleRangeRefresh();
        const nextScrollTop = viewTime.scrollTop || 0;
        const delta = nextScrollTop - lastScrollTop;
        if (Math.abs(delta) < scrollDeltaThreshold) {
            return;
        }
        if (delta > 0) {
            setTimeFilterCollapsed(filterBar, toggleButton, true);
        } else {
            setTimeFilterCollapsed(filterBar, toggleButton, false);
        }
        lastScrollTop = viewTime.scrollTop || nextScrollTop;
    };

    viewTime.addEventListener('scroll', handleScroll, { passive: true });
    viewTime.dataset.filterScrollBound = 'true';
    setTimeFilterCollapsed(filterBar, toggleButton, timeFilterManualCollapsed);
    updateTimeFilterOffset();
    refreshTimeFilterVisibleRange();
    window.addEventListener('resize', updateTimeFilterOffset);
}

function bindTimeFilterControls() {
    const filterBar = document.getElementById('time-filter-bar');
    const toggleButton = document.getElementById('time-filter-toggle');
    const searchInput = document.getElementById('time-filter-search');
    const dateFromInput = document.getElementById('time-filter-date-from');
    const dateToInput = document.getElementById('time-filter-date-to');
    const gpsSelect = document.getElementById('time-filter-gps');
    const devicesRoot = document.getElementById('time-filter-devices');
    const devicesSummary = document.getElementById('time-filter-devices-summary');
    let devicesOptions = document.getElementById('time-filter-devices-options');
    const devicesPanel = getDeviceFilterPanelElements().panel;
    const devicesSelectAll = document.getElementById('time-filter-devices-select-all');
    const resetButton = document.getElementById('time-filter-reset');

    if (!searchInput || searchInput.dataset.bound === 'true') {
        syncTimeFilterControls();
        updateTimeFilterOffset();
        return;
    }

    if (filterBar && toggleButton) {
        const panel = document.getElementById('time-filter-panel');
        toggleButton.addEventListener('click', () => {
            setTimeFilterCollapsed(filterBar, toggleButton, !filterBar.classList.contains('is-collapsed'));
        });
        panel?.addEventListener('transitionend', (event) => {
            if (event.propertyName === 'grid-template-rows' || event.propertyName === 'opacity' || event.propertyName === 'margin-top') {
                updateTimeFilterOffset();
            }
        });
    }

    const rerender = () => {
        if (isLocalProcessingComplete()) {
            scheduleTimeViewRender();
            return;
        }
        if (isLocalMode) {
            renderLocalTimeView();
            return;
        }
        scheduleTimeViewRender();
    };

    syncTimeFilterDeviceOptions();
    devicesOptions = document.getElementById('time-filter-devices-options');

    searchInput.addEventListener('input', (event) => {
        timeFilterState.searchText = event.target.value || '';
        rerender();
    });
    dateFromInput.addEventListener('change', (event) => {
        timeFilterState.dateFrom = event.target.value || '';
        rerender();
    });
    dateToInput.addEventListener('change', (event) => {
        timeFilterState.dateTo = event.target.value || '';
        rerender();
    });
    gpsSelect.addEventListener('change', (event) => {
        timeFilterState.gpsMode = event.target.value || 'all';
        rerender();
    });
    devicesOptions?.addEventListener('change', () => {
        timeFilterState.devices = Array.from(devicesOptions.querySelectorAll('input[type="checkbox"]:checked')).map(input => input.value);
        rerender();
    });
    devicesSelectAll?.addEventListener('click', () => {
        timeFilterState.devices = isAllDevicesSelected() ? [] : getAvailableDeviceOptions();
        syncTimeFilterControls();
        rerender();
    });
    devicesSummary?.addEventListener('mouseenter', () => {
        cancelDeviceFilterClose();
        setDeviceFilterOpen(true);
    });
    devicesSummary?.addEventListener('focus', () => {
        cancelDeviceFilterClose();
        setDeviceFilterOpen(true);
    });
    bindDeviceFilterHoverState(devicesRoot, devicesPanel);
    devicesRoot?.addEventListener('focusout', (event) => {
        if (devicesRoot.contains(event.relatedTarget) || devicesPanel?.contains(event.relatedTarget)) return;
        scheduleDeviceFilterClose();
    });
    devicesPanel?.addEventListener('focusout', (event) => {
        if (devicesRoot?.contains(event.relatedTarget) || devicesPanel.contains(event.relatedTarget)) return;
        scheduleDeviceFilterClose();
    });
    resetButton.addEventListener('click', () => {
        timeFilterState = createEmptyTimeFilterState();
        syncTimeFilterControls();
        rerender();
    });

    searchInput.dataset.bound = 'true';
    syncTimeFilterControls();
    bindTimeViewScrollEffects();
    window.addEventListener('resize', () => {
        if (isDeviceFilterOpen()) {
            positionDeviceFilterPanel();
        }
    });
}

function markLocalDataDirty() {
    localDataDirty = true;
}

function clearLocalDataDirty() {
    localDataDirty = false;
}

function hideMapPickHomeBanner() {
    document.getElementById('map-pick-home-banner')?.remove();
    document.getElementById('map-container')?.classList.remove('is-picking-home');
}

function ensureLeafletDefaultMarkerIcons() {
    if (!window.L?.Icon?.Default) return;

    const options = window.L.Icon.Default.prototype.options;
    const iconUrl = 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png';
    const iconRetinaUrl = 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png';
    const shadowUrl = 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png';

    if (options.iconUrl === iconUrl && options.iconRetinaUrl === iconRetinaUrl && options.shadowUrl === shadowUrl) {
        return;
    }

    delete window.L.Icon.Default.prototype._getIconUrl;
    window.L.Icon.Default.imagePath = '';
    options.iconUrl = iconUrl;
    options.iconRetinaUrl = iconRetinaUrl;
    options.shadowUrl = shadowUrl;

    console.log('[map-pick-home] configured default marker icons', {
        iconUrl: options.iconUrl,
        iconRetinaUrl: options.iconRetinaUrl,
        shadowUrl: options.shadowUrl,
        imagePath: window.L.Icon.Default.imagePath
    });
}

function showMapPickHomeBanner(message, onCancel) {
    hideMapPickHomeBanner();
    const container = document.getElementById('view-map');
    if (!container) return;

    const banner = document.createElement('div');
    banner.id = 'map-pick-home-banner';
    banner.className = 'map-pick-home-banner';

    const text = document.createElement('div');
    text.className = 'map-pick-home-banner-text';
    text.textContent = message;

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.textContent = '取消';
    cancelBtn.addEventListener('click', onCancel);

    banner.appendChild(text);
    banner.appendChild(cancelBtn);
    container.appendChild(banner);

    return banner;
}

function showMapPickHomeConfirmBanner(lat, lon, onConfirm, onCancel) {
    const banner = showMapPickHomeBanner(
        `确认将该位置设为家的位置？ 纬度 ${lat.toFixed(6)}，经度 ${lon.toFixed(6)}`,
        onCancel
    );
    const mapContainer = document.getElementById('map-container');
    mapContainer?.classList.add('is-picking-home');
    if (!banner) return null;

    const actions = document.createElement('div');
    actions.className = 'map-pick-home-banner-actions';

    const confirmBtn = document.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.textContent = '确认';
    confirmBtn.className = 'map-pick-home-banner-confirm';
    confirmBtn.addEventListener('click', onConfirm);

    const cancelBtn = banner.querySelector('button');
    cancelBtn.textContent = '重选';

    actions.appendChild(confirmBtn);
    banner.appendChild(actions);
    return banner;
}

async function cancelMapPickHome() {
    const returnTab = mapPickHomeState?.returnTab || 'view-journey';
    mapPickHomeState = null;
    if (mapPickHomeMarker && mapInstance) {
        mapInstance.removeLayer(mapPickHomeMarker);
        mapPickHomeMarker = null;
    }
    hideMapPickHomeBanner();
    if (typeof window.activateAppTab === 'function') {
        await window.activateAppTab(returnTab);
    }
}

function formatProgressPercent(completed, total) {
    const safeCompleted = Number(completed) || 0;
    const safeTotal = Number(total) || 0;
    if (safeTotal <= 0) return 100;
    return Math.max(0, Math.min(100, Math.round((safeCompleted / safeTotal) * 100)));
}

function flushGlobalStatus() {
    const statusEl = document.getElementById('global-status');
    const textEl = document.getElementById('global-status-text');
    if (!statusEl || !textEl) return;

    statusEl.dataset.state = globalStatusState.state;
    textEl.textContent = globalStatusState.text;
}

function setGlobalStatus(state, text, options = {}) {
    const immediate = options.immediate === true || state === 'error';

    globalStatusPending = { state, text };
    if (immediate) {
        if (globalStatusTimer) {
            clearTimeout(globalStatusTimer);
            globalStatusTimer = null;
        }
        globalStatusState = globalStatusPending;
        flushGlobalStatus();
        globalStatusPending = null;
        return;
    }

    if (globalStatusTimer) {
        return;
    }

    globalStatusTimer = setTimeout(() => {
        globalStatusTimer = null;
        if (!globalStatusPending) return;
        globalStatusState = globalStatusPending;
        globalStatusPending = null;
        flushGlobalStatus();
    }, 180);
}

function beginLocalProtectedWork(label) {
    localProtectedWorkCount++;
    console.log('[LOCAL] 保护进程开始:', label, 'count =', localProtectedWorkCount);
    return () => {
        localProtectedWorkCount = Math.max(0, localProtectedWorkCount - 1);
        console.log('[LOCAL] 保护进程结束:', label, 'count =', localProtectedWorkCount);
        if (localProtectedWorkCount > 0) return;

        const waiters = localProtectedWaiters;
        localProtectedWaiters = [];
        waiters.forEach(resolve => resolve());

        if (localTimeRenderPendingAfterProtection) {
            localTimeRenderPendingAfterProtection = false;
            queueMicrotask(() => {
                if (isLocalMode) renderTimeView();
            });
        }
    };
}

function waitForLocalProtectedWork() {
    if (localProtectedWorkCount === 0) return Promise.resolve();
    return new Promise(resolve => localProtectedWaiters.push(resolve));
}

function scheduleLocalMetadataPersist() {
    if (!localDirHandle || !LocalProcessorModule || !isLocalMode) return Promise.resolve();

    localMetadataPersistPromise = Promise.allSettled([localMetadataPersistPromise, localThumbPersistPromise])
        .then(() => undefined)
        .catch(() => { })
        .then(async () => {
            const endProtectedWork = beginLocalProtectedWork('调度保存元数据');
            try {
                await LocalProcessorModule.writePhotoEntryData(localDirHandle, photos, appConfig, dataJsonMeta);
            } finally {
                endProtectedWork();
            }
        });

    return localMetadataPersistPromise;
}

async function persistMetadataSnapshot() {
    if (!localDirHandle || !LocalProcessorModule || !isLocalMode) return;

    localMetadataPersistPromise = localMetadataPersistPromise
        .catch(() => { })
        .then(async () => {
            const endProtectedWork = beginLocalProtectedWork('保存元数据');
            setGlobalStatus('processing', '正在保存元数据');
            try {
                await LocalProcessorModule.writePhotoEntryData(localDirHandle, photos, appConfig, dataJsonMeta);
                markLocalDataDirty();
            } finally {
                endProtectedWork();
            }
        });

    return localMetadataPersistPromise;
}

async function persistAutoGeneratedCache() {
    if (!localDirHandle || !LocalProcessorModule || !isLocalMode) return;

    localThumbPersistPromise = localThumbPersistPromise
        .catch(() => { })
        .then(async () => {
            const endProtectedWork = beginLocalProtectedWork('写缩略图缓存');
            let lastStatusAt = 0;
            let lastPercent = -1;
            const updateSaveProgress = ({ percent }) => {
                const safePercent = Math.max(0, Math.min(100, Number(percent) || 0));
                const now = Date.now();
                if (safePercent < 100 && lastPercent >= 0 && safePercent === lastPercent && now - lastStatusAt < 1000) {
                    return;
                }
                if (safePercent < 100 && lastStatusAt > 0 && now - lastStatusAt < 1000) {
                    return;
                }
                lastPercent = safePercent;
                lastStatusAt = now;
                setGlobalStatus('processing', `正在保存已生成的缩略图缓存 ${safePercent}%`);
            };

            try {
                updateSaveProgress({ percent: 0 });
                appConfig.journey = getJourneyConfigSnapshot();
                await LocalProcessorModule.saveDataJson(localDirHandle, photos, appConfig, updateSaveProgress, dataJsonMeta);
                updateSaveProgress({ percent: 100 });
                photos.forEach(photo => {
                    if (photo._processed && photo._thumbBlob) {
                        photo._savedThumbPath = LocalProcessorModule.getThumbCachePath(photo);
                    }
                });
                markLocalDataDirty();
                setGlobalStatus('saved', '缩略图缓存已自动保存');
            } finally {
                endProtectedWork();
            }
        });

    return localThumbPersistPromise;
}

function createEmptyAppConfig() {
    return {
        journey: {
            params: null,
            selectedHome: null,
            manualSelectedHome: null,
            homeCandidates: [],
            cityGroups: [],
            cityCache: [],
            journeyCityCache: [],
        },
    };
}

function normalizeCoordinateKey(lat, lon) {
    if (lat == null || lon == null) return null;
    return `${Number(lat).toFixed(2)},${Number(lon).toFixed(2)}`;
}

function normalizeCityName(city) {
    return (city || '未知地点').trim();
}

function computeMedian(values) {
    if (!Array.isArray(values) || values.length === 0) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 0
        ? (sorted[mid - 1] + sorted[mid]) / 2
        : sorted[mid];
}

function buildCoordinateGroupMeta(coordinates) {
    if (!Array.isArray(coordinates) || coordinates.length === 0) {
        return { lat: null, lon: null, radiusKm: 0, count: 0 };
    }

    const lat = computeMedian(coordinates.map(item => item.lat));
    const lon = computeMedian(coordinates.map(item => item.lon));
    const radiusKm = coordinates.reduce((maxRadius, item) => {
        return Math.max(maxRadius, getDistance(lat, lon, item.lat, item.lon));
    }, 0);

    return {
        lat,
        lon,
        radiusKm,
        count: coordinates.reduce((sum, item) => sum + (item.count || 0), 0),
    };
}

function normalizeHomeCandidate(candidate) {
    const coordinates = Array.isArray(candidate.coordinates) && candidate.coordinates.length > 0
        ? candidate.coordinates.map(item => ({
            lat: item.lat,
            lon: item.lon,
            count: item.count || 0,
        }))
        : [{ lat: candidate.lat, lon: candidate.lon, count: candidate.count || 0 }];

    const meta = buildCoordinateGroupMeta(coordinates);
    return {
        cityName: normalizeCityName(candidate.cityName),
        coordinates,
        lat: meta.lat,
        lon: meta.lon,
        radiusKm: Math.max(candidate.radiusKm || 0, meta.radiusKm),
        count: candidate.count || meta.count,
    };
}

function createCityGroupId(cityName, coordinates) {
    const cityPart = normalizeCityName(cityName)
        .toLowerCase()
        .replace(/\s+/g, '-')
        .replace(/[^a-z0-9\u4e00-\u9fa5-]/g, '');
    const coordinatePart = (coordinates || [])
        .map(item => normalizeCoordinateKey(item.lat, item.lon))
        .filter(Boolean)
        .sort()
        .join('|');
    return `${cityPart}:${coordinatePart}`;
}

function createCityGroup(candidate) {
    const normalized = normalizeHomeCandidate(candidate);
    return {
        id: createCityGroupId(normalized.cityName, normalized.coordinates),
        cityName: normalized.cityName,
        coordinates: normalized.coordinates.map(item => ({
            lat: item.lat,
            lon: item.lon,
            count: item.count || 0,
        })),
        lat: normalized.lat,
        lon: normalized.lon,
        radiusKm: normalized.radiusKm,
        count: normalized.count,
    };
}

function indexCityGroups(cityGroups) {
    const byId = new Map();
    cityGroups.forEach(group => {
        byId.set(group.id, group);
    });
    return byId;
}

function resolveCityGroupRef(ref, cityGroupIndex) {
    if (!ref || !ref.groupId) return null;
    const group = cityGroupIndex.get(ref.groupId);
    if (!group) return null;
    return {
        ...group,
        ...ref,
    };
}

function upsertCityGroup(cityGroups, candidate) {
    const group = createCityGroup(candidate);
    const existingIndex = cityGroups.findIndex(item => item.id === group.id);
    if (existingIndex >= 0) {
        cityGroups[existingIndex] = group;
    } else {
        cityGroups.push(group);
    }
    return group;
}

function buildCityCacheRef(key, groupId, cityName) {
    return { key, groupId, cityName: normalizeCityName(cityName) };
}

function findCityCacheRef(cacheEntries, key, cityGroupIndex) {
    const entry = cacheEntries.find(item => item.key === key);
    if (!entry) return null;
    return resolveCityGroupRef(entry, cityGroupIndex) || entry;
}

function areCoordinateGroupsEquivalent(a, b) {
    if (!a || !b) return false;
    const cityMatched = normalizeCityName(a.cityName) === normalizeCityName(b.cityName);
    if (!cityMatched) return false;

    const aKeys = (a.coordinates || []).map(item => normalizeCoordinateKey(item.lat, item.lon)).sort();
    const bKeys = (b.coordinates || []).map(item => normalizeCoordinateKey(item.lat, item.lon)).sort();
    if (aKeys.length && bKeys.length) {
        return aKeys.length === bKeys.length && aKeys.every((key, index) => key === bKeys[index]);
    }

    return normalizeCoordinateKey(a.lat, a.lon) === normalizeCoordinateKey(b.lat, b.lon);
}

function mergeCandidatesByCity(candidates) {
    const groups = new Map();

    candidates.forEach((candidate) => {
        const cityName = normalizeCityName(candidate.cityName);
        const group = groups.get(cityName) || {
            cityName,
            coordinates: [],
        };

        (candidate.coordinates || [{ lat: candidate.lat, lon: candidate.lon, count: candidate.count || 0 }]).forEach((item) => {
            const key = normalizeCoordinateKey(item.lat, item.lon);
            const existing = group.coordinates.find(coord => normalizeCoordinateKey(coord.lat, coord.lon) === key);
            if (existing) {
                existing.count += item.count || 0;
            } else {
                group.coordinates.push({ lat: item.lat, lon: item.lon, count: item.count || 0 });
            }
        });

        groups.set(cityName, group);
    });

    return Array.from(groups.values()).map(group => {
        const meta = buildCoordinateGroupMeta(group.coordinates);
        return {
            cityName: group.cityName,
            coordinates: group.coordinates.sort((a, b) => b.count - a.count),
            lat: meta.lat,
            lon: meta.lon,
            radiusKm: meta.radiusKm,
            count: meta.count,
        };
    }).sort((a, b) => b.count - a.count);
}

function shouldMergeCandidateByCity(candidate) {
    return normalizeCityName(candidate?.cityName) !== '未知地点';
}

function prepareHomeCandidatesForPersistence(candidates) {
    const normalized = candidates.map(normalizeHomeCandidate);
    const mergedKnownCityCandidates = mergeCandidatesByCity(
        normalized.filter(candidate => shouldMergeCandidateByCity(candidate))
    );
    const unknownCityCandidates = normalized.filter(candidate => !shouldMergeCandidateByCity(candidate));
    return [...mergedKnownCityCandidates, ...unknownCityCandidates]
        .map(createCityGroup)
        .sort((a, b) => b.count - a.count);
}

function mergeAppConfig(rawConfig) {
    const base = createEmptyAppConfig();
    if (!rawConfig || typeof rawConfig !== 'object') return base;
    const journey = rawConfig.journey || {};
    const cityGroups = Array.isArray(journey.cityGroups)
        ? journey.cityGroups.map(createCityGroup)
        : [];
    const cityGroupIndex = indexCityGroups(cityGroups);
    return {
        journey: {
            params: journey.params || null,
            selectedHome: resolveCityGroupRef(journey.selectedHome, cityGroupIndex),
            manualSelectedHome: resolveCityGroupRef(journey.manualSelectedHome, cityGroupIndex),
            homeCandidates: Array.isArray(journey.homeCandidates)
                ? journey.homeCandidates.map(ref => resolveCityGroupRef(ref, cityGroupIndex)).filter(Boolean)
                : [],
            cityGroups,
            cityCache: Array.isArray(journey.cityCache) ? journey.cityCache : [],
            journeyCityCache: Array.isArray(journey.journeyCityCache) ? journey.journeyCityCache : [],
        },
    };
}

function parseDataPayload(payload) {
    if (Array.isArray(payload)) {
        return { photos: payload, config: createEmptyAppConfig(), meta: null };
    }
    if (payload && typeof payload === 'object' && Array.isArray(payload.photos)) {
        return {
            photos: payload.photos,
            config: mergeAppConfig(payload.config),
            meta: payload.meta && typeof payload.meta === 'object' ? payload.meta : null,
        };
    }
    return { photos: [], config: createEmptyAppConfig(), meta: null };
}

function normalizeDataJsonRawPath(rawPath) {
    return typeof rawPath === 'string'
        ? rawPath.replace(/^\.\/?/, '').replace(/\\/g, '/')
        : '';
}

function hydrateCityCachesFromConfig() {
    const cityGroupIndex = indexCityGroups(appConfig.journey.cityGroups);
    [...appConfig.journey.cityCache, ...appConfig.journey.journeyCityCache].forEach(entry => {
        if (!entry?.key) return;
        const resolved = resolveCityGroupRef(entry, cityGroupIndex);
        cityCache[entry.key] = resolved?.cityName || entry.cityName || '未知地点';
    });
}

function getSystemTheme() {
    return window.matchMedia(THEME_MEDIA_QUERY).matches ? 'light' : 'dark';
}

function getStoredThemePreference() {
    try {
        const value = localStorage.getItem(THEME_STORAGE_KEY);
        return value === 'light' || value === 'dark' || value === 'system' ? value : null;
    } catch {
        return null;
    }
}

function updateThemeToggleUi(themeMode, resolvedTheme) {
    const button = document.getElementById('btn-theme-toggle');
    const label = document.getElementById('btn-theme-toggle-label');
    if (!button || !label) return;

    button.dataset.themeMode = themeMode;

    if (themeMode === 'system') {
        const systemLabel = resolvedTheme === 'light' ? '跟随系统（当前亮色）' : '跟随系统（当前暗色）';
        button.setAttribute('aria-pressed', 'false');
        button.setAttribute('title', systemLabel);
        button.setAttribute('aria-label', systemLabel);
        label.textContent = '跟随系统';
        return;
    }

    const isLight = resolvedTheme === 'light';
    button.setAttribute('aria-pressed', 'true');
    button.setAttribute('title', isLight ? '主题：亮色' : '主题：暗色');
    button.setAttribute('aria-label', isLight ? '主题：亮色' : '主题：暗色');
    label.textContent = isLight ? '亮色' : '暗色';
}

function applyTheme(themeMode) {
    const nextMode = themeMode === 'light' || themeMode === 'dark' ? themeMode : 'system';
    const resolvedTheme = nextMode === 'system' ? getSystemTheme() : nextMode;
    document.documentElement.dataset.theme = resolvedTheme;
    updateThemeToggleUi(nextMode, resolvedTheme);
}

function persistThemePreference(themeMode) {
    try {
        localStorage.setItem(THEME_STORAGE_KEY, themeMode);
    } catch {
        // 忽略本地存储不可用的情况
    }
}

function getNextThemeMode(currentMode) {
    if (currentMode === 'dark') return 'light';
    if (currentMode === 'light') return 'system';
    return 'dark';
}

function setupThemeToggle() {
    const mediaQuery = window.matchMedia(THEME_MEDIA_QUERY);
    const storedTheme = getStoredThemePreference() || 'dark';
    applyTheme(storedTheme);

    mediaQuery.addEventListener('change', (event) => {
        if (getStoredThemePreference() !== 'system') return;
        applyTheme('system');
    });

    document.getElementById('btn-theme-toggle')?.addEventListener('click', () => {
        const currentMode = getStoredThemePreference() || 'dark';
        const nextThemeMode = getNextThemeMode(currentMode);
        applyTheme(nextThemeMode);
        persistThemePreference(nextThemeMode);
    });
}

// 初始化
async function init() {
    console.log('[INIT] init() 开始');
    setupThemeToggle();
    initTabs();
    initPhotoSwipe();
    initHomeAnniversaryControls();
    await loadReverseGeocodeFallbackData();
    bindTimeFilterControls();

    document.getElementById('nav-home-button')?.addEventListener('click', async () => {
        if (typeof window.activateAppTab === 'function') {
            await window.activateAppTab('view-welcome');
        }
        document.getElementById('view-welcome')?.scrollTo({
            top: 0,
            behavior: 'smooth'
        });
    });

    // 绑定本地文件夹按钮
    document.getElementById('btn-organize-local').addEventListener('click', organizeLocalPhotos);
    document.getElementById('btn-open-local').addEventListener('click', openLocalFolder);
    document.getElementById('btn-delete-cache').addEventListener('click', deleteLocalCache);

    const openedRecentLocalFolder = await tryOpenRecentLocalFolder();
    if (openedRecentLocalFolder) return;

    try {
        const remoteDataJsonPath = getRemoteDataJsonPath();
        console.log('[INIT] 开始 fetch', remoteDataJsonPath);
        const response = await fetch(remoteDataJsonPath);
        console.log('[INIT] fetch 完成, localDirHandle =', localDirHandle, 'status =', response.status);
        if (localDirHandle) { console.log('[INIT] 已有 localDirHandle，跳过服务器数据'); return; }
        if (!response.ok) throw new Error('无法加载 data.json');
        const payload = parseDataPayload(await response.json());
        photos = payload.photos;
        appConfig = payload.config;
        dataJsonMeta = payload.meta;
        hydrateCityCachesFromConfig();
        dataJsonSource = { mode: 'remote', path: remoteDataJsonPath };
        console.log('[INIT] 服务器数据加载成功，共', photos.length, '张');

        // 按时间戳降序排序 (最新的在前面)
        photos.sort((a, b) => b.timestamp - a.timestamp);

        renderHomeDashboard(photos);
        renderTimeView();
        initJourneyView();
        bindWelcomeInteractions();
        // 地图视图在首次切换到该 Tab 时初始化，避免容器尺寸问题
    } catch (err) {
        console.log('[INIT] catch 触发, localDirHandle =', localDirHandle, 'err =', err.message);
        if (localDirHandle) { console.log('[INIT] 已有 localDirHandle，跳过欢迎页'); return; }
        const serverSourceState = await detectServerSourceState();
        const emptyState = getServerSourceEmptyState(serverSourceState);
        console.error('[INIT] 显示欢迎页（%s）', emptyState.title);
        renderSourceWelcomeState(emptyState);
        bindWelcomeInteractions();
        if (shouldDefaultToWelcome(serverSourceState)) {
            await window.activateAppTab?.('view-welcome');
        }
    }
}

function organizeLocalPhotos() {
    if (!localDirHandle || !isLocalMode) {
        alert('请先选择本地文件夹。');
        return;
    }
    if (organizeInFlight) {
        alert('正在整理本地照片，请等待当前任务完成。');
        return;
    }

    const overlay = document.createElement('div');
    overlay.className = 'journey-modal-overlay organize-modal-overlay';
    overlay.innerHTML = `
        <div class="journey-modal organize-modal" role="dialog" aria-modal="true" aria-labelledby="organize-modal-title">
            <div class="journey-modal-header">
                <div id="organize-modal-title" class="journey-modal-title">整理本地照片</div>
                <button class="journey-modal-close" type="button" aria-label="关闭">×</button>
            </div>
            <form class="journey-modal-body organize-modal-body">
                <div class="organize-option-group">
                    <div class="organize-option-title">照片来源</div>
                    <label class="organize-option-item">
                        <input type="radio" name="source-scope" value="recursive" checked>
                        <span>递归搜索到的所有照片</span>
                    </label>
                    <label class="organize-option-item">
                        <input type="radio" name="source-scope" value="root-only">
                        <span>仅根文件夹一层</span>
                    </label>
                </div>
                <div class="organize-option-group">
                    <div class="organize-option-title">目录结构</div>
                    <label class="organize-option-item">
                        <input id="organize-split-month" type="checkbox" checked>
                        <span>细分到月份文件夹</span>
                    </label>
                </div>
                <div class="organize-modal-hint">将按照片时间移动到年份文件夹；勾选后会进一步移动到对应月份文件夹。若目标位置存在同名文件，将跳过原文件。</div>
                <div class="organize-modal-actions">
                    <button class="nav-action organize-reset-btn" type="button">清除整理结果</button>
                    <button class="nav-action organize-confirm-btn" type="submit">开始整理</button>
                    <button class="nav-action organize-cancel-btn" type="button">取消</button>
                </div>
            </form>
        </div>`;

    const closeBtn = overlay.querySelector('.journey-modal-close');
    const cancelBtn = overlay.querySelector('.organize-cancel-btn');
    const resetBtn = overlay.querySelector('.organize-reset-btn');
    const form = overlay.querySelector('form');

    let cleanupEscapeBinding = () => { };
    const close = () => {
        cleanupEscapeBinding();
        cleanupEscapeBinding = () => { };
        overlay.classList.remove('active');
        overlay.addEventListener('transitionend', () => overlay.remove(), { once: true });
    };

    cleanupEscapeBinding = bindModalEscapeToClose(overlay, close);

    closeBtn.addEventListener('click', close);
    cancelBtn.addEventListener('click', close);
    resetBtn.addEventListener('click', async () => {
        const confirmed = confirm('将把年份/月份文件夹中的照片移回根目录，并删除清空后的空文件夹。\n\n如果根目录存在同名文件，将跳过该照片并保留原文件与所在子文件夹。\n此操作将破坏当前整理后的目录结构，确认继续？');
        if (!confirmed) {
            return;
        }

        close();
        await clearOrganizeLocalPhotos();
    });
    overlay.addEventListener('click', (event) => {
        if (event.target === overlay) {
            close();
        }
    });

    form.addEventListener('submit', async (event) => {
        event.preventDefault();
        close();

        const sourceScope = overlay.querySelector('input[name="source-scope"]:checked')?.value || 'recursive';
        const splitByMonth = overlay.querySelector('#organize-split-month')?.checked === true;
        await runOrganizeLocalPhotos({ sourceScope, splitByMonth });
    });

    document.body.appendChild(overlay);
    requestAnimationFrame(() => overlay.classList.add('active'));
}

async function runOrganizeLocalPhotos(options) {
    if (!localDirHandle || !isLocalMode) return;

    if (!LocalProcessorModule) {
        LocalProcessorModule = await import('./local-processor.js');
    }

    const organizeButton = createButtonProgressController('btn-organize-local', '.nav-progress-action__label');
    organizeInFlight = Promise.resolve()
        .then(async () => {
            organizeButton.start('整理中... 0%', 0);
            setGlobalStatus('processing', '正在整理本地照片 0%');

            const summary = await LocalProcessorModule.organizePhotosByDate(localDirHandle, {
                sourceScope: options.sourceScope,
                splitByMonth: options.splitByMonth,
                concurrency: 4,
            }, ({ percent, moved, skipped }) => {
                const safePercent = Math.max(0, Math.min(100, Number(percent) || 0));
                const text = `整理中... ${safePercent}%`;
                organizeButton.setProgress(safePercent, text);
                setGlobalStatus('processing', `正在整理本地照片 ${safePercent}%`);
                const progress = document.getElementById('local-progress');
                if (progress) {
                    progress.style.display = 'block';
                    progress.textContent = `正在整理本地照片 · 已移动 ${moved} 张，跳过 ${skipped} 张`;
                }
            });

            let dataJsonRewriteSummary = { updated: 0, total: 0 };
            if (summary.moves?.length) {
                dataJsonRewriteSummary = await LocalProcessorModule.rewriteDataJsonRawPaths(localDirHandle, summary.moves);
            }

            organizeButton.setProgress(100, '整理完成 100%');
            setGlobalStatus('saved', `整理完成，已移动 ${summary.moved} 张`);
            alert(`整理完成。\n\n已移动 ${summary.moved} 张，跳过 ${summary.skipped} 张。\n已更新 data.json 中 ${dataJsonRewriteSummary.updated} 条 raw 路径。`);
            await loadFromLocal(localDirHandle);
        })
        .catch((error) => {
            console.error('整理本地照片失败:', error);
            setGlobalStatus('error', '整理本地照片失败');
            alert(`整理本地照片失败: ${error.message}`);
        })
        .finally(() => {
            organizeInFlight = null;
            organizeButton.reset();
        });

    return organizeInFlight;
}

async function clearOrganizeLocalPhotos() {
    if (!localDirHandle || !isLocalMode) return;

    if (!LocalProcessorModule) {
        LocalProcessorModule = await import('./local-processor.js');
    }

    const organizeButton = createButtonProgressController('btn-organize-local', '.nav-progress-action__label');
    organizeInFlight = Promise.resolve()
        .then(async () => {
            organizeButton.start('清除中... 0%', 0);
            setGlobalStatus('processing', '正在清除整理结果 0%');

            const summary = await LocalProcessorModule.clearOrganizedPhotos(localDirHandle, ({ percent, moved, skipped, removedDirs }) => {
                const safePercent = Math.max(0, Math.min(90, Number(percent) || 0));
                organizeButton.setProgress(safePercent, `清除中... ${safePercent}%`);
                setGlobalStatus('processing', `正在清除整理结果 ${safePercent}%`);
                const progress = document.getElementById('local-progress');
                if (progress) {
                    progress.style.display = 'block';
                    progress.textContent = `正在清除整理结果 · 已回收 ${moved} 张，跳过 ${skipped} 张，已删除空文件夹 ${removedDirs} 个`;
                }
            });

            let dataJsonRewriteSummary = { updated: 0, total: 0 };
            if (summary.moves?.length) {
                organizeButton.setProgress(95, '正在更新 data.json... 95%');
                setGlobalStatus('processing', '正在清除整理结果 95%');
                const progress = document.getElementById('local-progress');
                if (progress) {
                    progress.style.display = 'block';
                    progress.textContent = '正在更新 data.json 中的照片路径...';
                }
                dataJsonRewriteSummary = await LocalProcessorModule.rewriteDataJsonRawPaths(localDirHandle, summary.moves);
            }

            organizeButton.setProgress(100, '已清除 100%');
            setGlobalStatus('saved', `已清除整理结果，回收 ${summary.moved} 张`);
            alert(`清除完成。\n\n已回收 ${summary.moved} 张，跳过 ${summary.skipped} 张，删除空文件夹 ${summary.removedDirs} 个。\n已更新 data.json 中 ${dataJsonRewriteSummary.updated} 条 raw 路径。`);
            await loadFromLocal(localDirHandle);
        })
        .catch((error) => {
            console.error('清除整理结果失败:', error);
            setGlobalStatus('error', '清除整理结果失败');
            alert(`清除整理结果失败: ${error.message}`);
        })
        .finally(() => {
            organizeInFlight = null;
            organizeButton.reset();
        });

    return organizeInFlight;
}

// 本地文件夹选择
async function openLocalFolder() {
    if (!window.showDirectoryPicker) {
        alert('您的浏览器不支持文件夹选择功能，请在电脑端使用最新版 Chrome 或 Edge 浏览器。');
        return;
    }
    try {
        const dirHandle = await window.showDirectoryPicker({ mode: 'readwrite' });
        await loadFromLocal(dirHandle);
        await writeRecentLocalFolderRecord(dirHandle, Date.now());
    } catch (err) {
        if (err.name !== 'AbortError') {
            console.error('打开文件夹失败:', err);
        }
    }
}

async function loadFromLocal(dirHandle) {
    localDirHandle = dirHandle;
    // 清理之前的本地处理状态
    if (lazyProcessor) {
        lazyProcessor.destroy();
        lazyProcessor = null;
    }

    const grid = document.getElementById('photo-grid');
    const progress = document.getElementById('local-progress');
    grid.innerHTML = '';
    grid.className = 'photo-grid';
    grid.style.height = '';
    progress.style.display = 'block';
    progress.textContent = '正在扫描文件夹...';

    // 动态加载本地处理模块
    if (!LocalProcessorModule) {
        LocalProcessorModule = await import('./local-processor.js');
    }

    const isPrebuilt = await LocalProcessorModule.checkPrebuilt(dirHandle);

    if (isPrebuilt) {
        progress.textContent = '检测到预构建数据，正在加载...';

        // 1. 读取 data.json
        const dataFile = await (await dirHandle.getFileHandle('data.json')).getFile();
        const payload = parseDataPayload(JSON.parse(await dataFile.text()));
        const prebuiltData = payload.photos;
        appConfig = payload.config;
        dataJsonMeta = payload.meta;
        const hasBuildConfirmedPhotoCount = Number.isInteger(dataJsonMeta?.buildConfirmedPhotoCount);
        hydrateCityCachesFromConfig();
        fillMissingPhotoCitiesWithFallbackOnly(prebuiltData, { cacheGroup: 'cityCache' });
        dataJsonSource = { mode: 'local', path: 'data.json' };

        // 2. 获取文件句柄。build.js 确认过照片数时，data.json 是权威清单，只匹配清单内文件。
        progress.textContent = '正在匹配文件...';
        let lastMatchStatusAt = 0;
        let lastMatchPercent = -1;
        const updateMatchStatus = (completed, total) => {
            const safePercent = formatProgressPercent(completed, total);
            const now = Date.now();
            if (safePercent < 100 && lastMatchPercent >= 0 && safePercent === lastMatchPercent && now - lastMatchStatusAt < 1000) {
                return;
            }
            if (safePercent < 100 && lastMatchStatusAt > 0 && now - lastMatchStatusAt < 1000) {
                return;
            }
            lastMatchPercent = safePercent;
            lastMatchStatusAt = now;
            console.log('[LOCAL] 匹配文件进度', { completed, total, percent: safePercent });
            setGlobalStatus('processing', `正在匹配文件... ${safePercent}%`, { immediate: true });
        };
        updateMatchStatus(0, prebuiltData.length);
        if (hasBuildConfirmedPhotoCount) {
            const existingThumbs = await LocalProcessorModule.listExistingThumbs(dirHandle);
            let thumbsDirHandle = null;
            try { thumbsDirHandle = await dirHandle.getDirectoryHandle('thumbs'); } catch { }

            photos = [];
            for (const [index, entry] of prebuiltData.entries()) {
                updateMatchStatus(index, prebuiltData.length);
                const rawPath = normalizeDataJsonRawPath(entry?.raw);
                let thumbPath = entry.thumb;
                const entryThumbId = typeof entry.id === 'string' ? entry.id.toLowerCase() : '';
                if (!thumbPath && entryThumbId && existingThumbs.has(entryThumbId)) {
                    thumbPath = existingThumbs.get(entryThumbId);
                }
                const isComplete = rawPath && thumbPath && entry.width > 0 && entry.height > 0;
                if (!isComplete) continue;

                const fileEntry = await LocalProcessorModule.getFileEntry(dirHandle, rawPath);
                if (!fileEntry) continue;

                let thumbUrl = thumbPath;
                if (thumbsDirHandle && thumbPath) {
                    try {
                        const thumbName = thumbPath.split('/').pop();
                        const thumbFile = await (await thumbsDirHandle.getFileHandle(thumbName)).getFile();
                        thumbUrl = URL.createObjectURL(thumbFile);
                    } catch { }
                }

                photos.push({
                    id: rawPath,
                    timestamp: entry.timestamp,
                    lat: entry.lat, lon: entry.lon,
                    city: typeof entry.city === 'string' ? entry.city : '',
                    sizeBytes: entry.sizeBytes ?? null,
                    width: entry.width, height: entry.height,
                    thumb: thumbUrl, raw: URL.createObjectURL(await fileEntry.fileHandle.getFile()),
                    exif: normalizePhotoExif(entry.exif),
                    _processed: true,
                    _savedThumbPath: thumbPath,
                });
            }
            updateMatchStatus(prebuiltData.length, prebuiltData.length);
            fillMissingPhotoCitiesWithFallbackOnly(photos, { cacheGroup: 'cityCache' });
        } else {
            const fileMap = new Map();
            const files = await LocalProcessorModule.scanDirectory(dirHandle);
            files.forEach(fileEntry => fileMap.set(fileEntry.path, fileEntry));
            const existingThumbs = await LocalProcessorModule.listExistingThumbs(dirHandle);

            let thumbsDirHandle = null;
            try { thumbsDirHandle = await dirHandle.getDirectoryHandle('thumbs'); } catch { }

            // 3. 合并：匹配预构建条目与文件句柄
            const prebuiltPaths = new Set();
            photos = [];
            const matchTotal = prebuiltData.length + fileMap.size;
            updateMatchStatus(0, matchTotal);

            for (const [index, entry] of prebuiltData.entries()) {
                updateMatchStatus(index, matchTotal);
                const rawPath = normalizeDataJsonRawPath(entry.raw);
                prebuiltPaths.add(rawPath);
                const fileEntry = fileMap.get(rawPath);
                const entryThumbId = typeof entry.id === 'string' ? entry.id.toLowerCase() : '';
                if (!entry.thumb && entryThumbId && existingThumbs.has(entryThumbId)) {
                    entry.thumb = existingThumbs.get(entryThumbId);
                }
                const isComplete = entry.thumb && entry.width > 0 && entry.height > 0;

                if (!fileEntry) {
                    continue;
                }

                if (isComplete) {
                    let thumbUrl = entry.thumb;
                    if (thumbsDirHandle && entry.thumb) {
                        try {
                            const thumbName = entry.thumb.split('/').pop();
                            const thumbFile = await (await thumbsDirHandle.getFileHandle(thumbName)).getFile();
                            thumbUrl = URL.createObjectURL(thumbFile);
                        } catch { }
                    }
                    const rawUrl = URL.createObjectURL(await fileEntry.fileHandle.getFile());
                    photos.push({
                        id: rawPath,
                        timestamp: entry.timestamp,
                        lat: entry.lat, lon: entry.lon,
                        city: typeof entry.city === 'string' ? entry.city : '',
                        sizeBytes: entry.sizeBytes ?? null,
                        width: entry.width, height: entry.height,
                        thumb: thumbUrl, raw: rawUrl,
                        exif: normalizePhotoExif(entry.exif),
                        _fileEntry: fileEntry,
                        _processed: true,
                        _savedThumbPath: entry.thumb,
                    });
                } else {
                    // 不完整：待重新处理
                    photos.push({
                        id: rawPath,
                        timestamp: entry.timestamp || Math.floor(fileEntry.lastModified / 1000),
                        lat: entry.lat || null, lon: entry.lon || null,
                        city: typeof entry.city === 'string' ? entry.city : '',
                        sizeBytes: entry.sizeBytes ?? null,
                        width: entry.width || 400, height: entry.height || 400,
                        thumb: null, raw: null,
                        exif: normalizePhotoExif(entry.exif),
                        _fileEntry: fileEntry,
                        _processed: false,
                        _savedThumbPath: entry.thumb || '',
                    });
                }
            }

            // 4. 添加 data.json 中没有的新文件。
            let fileIndex = 0;
            for (const [path, fileEntry] of fileMap) {
                updateMatchStatus(prebuiltData.length + fileIndex, matchTotal);
                fileIndex++;
                if (!prebuiltPaths.has(path)) {
                    photos.push({
                        id: path,
                        timestamp: Math.floor(fileEntry.lastModified / 1000),
                        lat: null, lon: null,
                        sizeBytes: null,
                        width: 400, height: 400,
                        thumb: null, raw: null,
                        _fileEntry: fileEntry,
                        _processed: false,
                    });
                }
            }
            updateMatchStatus(matchTotal, matchTotal);

            await fillSavedThumbPaths(dirHandle, photos, existingThumbs);
            const prebuiltCityChanged = fillMissingPhotoCitiesWithFallbackOnly(photos, { cacheGroup: 'cityCache' });
            if (prebuiltCityChanged) {
                await LocalProcessorModule.writePhotoEntryData(dirHandle, photos, appConfig, dataJsonMeta);
            }
        }

        photos.sort((a, b) => b.timestamp - a.timestamp);
        const incompleteCount = photos.filter(p => !p._processed).length;

        isLocalMode = true;
        renderHomeDashboard(photos);

        if (incompleteCount > 0) {
            progress.textContent = `已加载 ${photos.length - incompleteCount} 张，${incompleteCount} 张待处理...`;
            setLocalCacheActionVisibility(true);
            renderLocalTimeView();
        } else {
            progress.style.display = 'none';
            setLocalCacheActionVisibility(true);
            renderTimeView();
        }
    } else {
        isLocalMode = true;
        appConfig = createEmptyAppConfig();
        dataJsonMeta = null;
        dataJsonSource = { mode: 'local', path: 'data.json' };
        hydrateCityCachesFromConfig();
        progress.textContent = '正在扫描图片文件...';
        const files = await LocalProcessorModule.scanDirectory(dirHandle);
        const existingThumbs = await LocalProcessorModule.listExistingThumbs(dirHandle);

        if (files.length === 0) {
            progress.textContent = '';
            progress.style.display = 'none';
            grid.innerHTML = `
                <div class="source-welcome">
                    <div class="source-welcome-icon">🔍</div>
                    <div>未找到支持的图片文件</div>
                    <div class="source-welcome-hint">支持格式: JPG, PNG, WebP, HEIC, AVIF</div>
                </div>`;
            return;
        }

        // 创建照片存根
        photos = files.map(f => ({
            id: f.path,
            timestamp: Math.floor(f.lastModified / 1000),
            lat: null,
            lon: null,
            city: '',
            sizeBytes: null,
            width: 400,
            height: 400,
            thumb: null,
            raw: null,
            exif: null,
            _fileEntry: f,
            _processed: false,
            _savedThumbPath: '',
        }));

        await fillSavedThumbPaths(dirHandle, photos, existingThumbs);
        photos.sort((a, b) => b.timestamp - a.timestamp);
        renderHomeDashboard(photos);

        progress.textContent = `找到 ${photos.length} 张照片，即将加载...`;
        setLocalCacheActionVisibility(true);
        renderLocalTimeView();
    }

    // 重新初始化旅程视图
    initJourneyView();
    // 重置地图视图以便下次切换时重新加载
    if (mapInstance) {
        mapInstance.remove();
        mapInstance = null;
        clusterIndex = null;
        markersLayer = null;
    }
}

function setLocalCacheActionVisibility(visible) {
    const display = visible ? '' : 'none';
    document.getElementById('btn-organize-local').style.display = display;
    document.getElementById('btn-delete-cache').style.display = display;
}

async function fillSavedThumbPaths(dirHandle, photos, existingThumbs) {
    let skipped = 0;
    let thumbsDirHandle = null;
    try {
        thumbsDirHandle = await dirHandle.getDirectoryHandle('thumbs');
    } catch { }

    for (const photo of photos) {
        if (photo._processed || photo._savedThumbPath) continue;
        const thumbPath = LocalProcessorModule.getThumbCachePath(photo);
        const thumbId = thumbPath.split('/').pop()?.replace(/\.webp$/i, '').toLowerCase();
        if (!thumbId || !existingThumbs.has(thumbId)) continue;
        const savedThumbPath = existingThumbs.get(thumbId);
        photo.thumb = savedThumbPath;
        if (thumbsDirHandle) {
            try {
                const thumbName = savedThumbPath.split('/').pop();
                const thumbFile = await (await thumbsDirHandle.getFileHandle(thumbName)).getFile();
                photo.thumb = URL.createObjectURL(thumbFile);
            } catch { }
        }
        photo._savedThumbPath = savedThumbPath;
        skipped++;
    }
    return skipped;
}

function createButtonProgressController(buttonId, labelSelector) {
    const button = document.getElementById(buttonId);
    const labelEl = button.querySelector(labelSelector);
    const originalText = labelEl ? labelEl.textContent : button.textContent;

    return {
        button,
        originalText,
        setProgress(percent, text) {
            button.style.setProperty('--button-progress', String(Math.max(0, Math.min(100, percent))));
            if (labelEl) {
                labelEl.textContent = text;
            } else {
                button.textContent = text;
            }
        },
        start(text, percent = 0) {
            button.disabled = true;
            button.classList.add('is-saving');
            this.setProgress(percent, text);
        },
        reset() {
            button.classList.remove('is-saving');
            this.setProgress(0, originalText);
            button.disabled = false;
        },
    };
}

async function deleteLocalCache() {
    console.log('[DELETE] deleteLocalCache 开始, localDirHandle =', !!localDirHandle, 'isLocalMode =', isLocalMode);
    if (!localDirHandle || !isLocalMode) { console.log('[DELETE] 条件不满足，return'); return; }

    if (!LocalProcessorModule) {
        LocalProcessorModule = await import('./local-processor.js');
    }

    const deleteButton = createButtonProgressController('btn-delete-cache', '.nav-delete-cache__label');

    deleteButton.start('检查缓存中... 30%', 30);

    try {
        const inspection = await LocalProcessorModule.inspectGeneratedCache(localDirHandle);
        const summary = inspection.reasons.map(item => `- ${item}`).join('\n');

        if (!inspection.dataExists && !inspection.thumbsExists) {
            deleteButton.reset();
            alert(`未检测到可删除的缓存。\n\n${summary}`);
            return;
        }

        if (!inspection.looksGeneratedByProject) {
            deleteButton.reset();
            alert(`已取消删除。抽查发现当前 data.json 或 thumbs/ 不符合本项目生成特征。\n\n${summary}`);
            return;
        }

        deleteButton.setProgress(50, '等待确认... 50%');
        const confirmed = confirm(`已确认当前缓存由本项目生成：\n\n${summary}\n\n即将删除根目录下的照片缩略图和元数据。\n此操作不会影响你的照片，确认继续？`);
        if (!confirmed) {
            deleteButton.reset();
            return;
        }

        deleteButton.setProgress(80, '删除中... 80%');
        await LocalProcessorModule.deleteGeneratedCache(localDirHandle);
        deleteButton.setProgress(100, '✅ 已删除');
        alert('缓存已删除：data.json、thumbs/ 已移除');
    } catch (err) {
        console.error('[DELETE] 删除缓存失败:', err);
        alert('删除缓存失败: ' + err.message);
    } finally {
        setTimeout(() => {
            deleteButton.reset();
        }, 3000);
    }
}

// 本地模式: 懒加载网格渲染
function renderLocalTimeView() {
    if (localProtectedWorkCount > 0) {
        localTimeRenderPendingAfterProtection = true;
        console.log('[LOCAL] 本地保护进程运行中，延后时间页重渲染');
        return;
    }

    const grid = document.getElementById('photo-grid');
    const timeline = document.getElementById('timeline');
    const filteredEntries = getFilteredPhotoEntries();
    grid.innerHTML = '';
    resetTimeline(timeline);
    grid.style.height = '';
    grid.classList.add('local-grid-mode');
    updateTimeFilterSummary(filteredEntries.map(entry => entry.photo));

    const scrollContainer = document.getElementById('view-time');
    updateTimeFilterOffset();

    const progress = document.getElementById('local-progress');
    const alreadyProcessed = photos.filter(p => p._processed).length;
    const skippedThumbCount = photos.filter(p => !p._processed && p._savedThumbPath).length;
    const hasLocalProcessingWork = filteredEntries.some(({ photo }) => !photo._processed);
    const hasLocalThumbWork = filteredEntries.some(({ photo }) => !photo._processed && !photo._savedThumbPath);
    let processedCount = alreadyProcessed;

    if (skippedThumbCount > 0) {
        console.log(`[LOCAL] 跳过已存在缩略图 ${skippedThumbCount} 张`);
    }

    if (filteredEntries.length === 0) {
        if (lazyProcessor) {
            lazyProcessor.destroy();
            lazyProcessor = null;
        }
        if (progress && photos.length > 0) {
            progress.style.display = 'none';
        }
        showTimeFilterEmptyState(grid);
        return;
    }

    setGlobalStatus('processing', '正在提取照片时间与坐标');

    if (lazyProcessor) lazyProcessor.destroy();

    const endProcessingProtection = hasLocalProcessingWork
        ? beginLocalProtectedWork('提取元数据和生成缩略图')
        : null;
    let processingProtectionEnded = false;
    const finishProcessingProtection = () => {
        if (!endProcessingProtection || processingProtectionEnded) return;
        processingProtectionEnded = true;
        endProcessingProtection();
    };

    lazyProcessor = new LocalProcessorModule.LazyProcessor({
        root: scrollContainer,
        shouldSkipThumb: (index) => {
            const photo = photos[index];
            return !!photo?._savedThumbPath;
        },
        onMetadata: (index, result) => {
            const photo = photos[index];
            if (!photo) return;
            photo.timestamp = result.timestamp;
            photo.lat = result.lat;
            photo.lon = result.lon;
            photo.raw = result.raw;
            photo.sizeBytes = result.sizeBytes;
            photo.width = result.width;
            photo.height = result.height;
            photo.exif = normalizePhotoExif(result.exif);
            resolvePhotoCityWithFallbackOnly(photo, { cacheGroup: 'cityCache' });

            markLocalDataDirty();
            const percent = formatProgressPercent(index + 1, photos.length);
            setGlobalStatus('processing', `正在提取元数据 ${percent}%`);
        },
        onProcessed: (index, result) => {
            const photo = photos[index];
            if (!photo) return;
            photo.timestamp = result.timestamp;
            photo.lat = result.lat;
            photo.lon = result.lon;
            photo.sizeBytes = result.sizeBytes;
            photo.width = result.width;
            photo.height = result.height;
            photo.thumb = result.thumb;
            photo.raw = result.raw;
            photo.exif = normalizePhotoExif(result.exif);
            photo._thumbBlob = result.thumbBlob;
            photo._processed = true;
            resolvePhotoCityWithFallbackOnly(photo, { cacheGroup: 'cityCache' });

            markLocalDataDirty();
            const currentProcessedCount = photos.filter(p => p._processed).length;
            const percent = formatProgressPercent(currentProcessedCount, photos.length);
            setGlobalStatus('processing', `正在生成缩略图 ${percent}%`);

            // 更新 DOM
            const item = grid.querySelector(`[data-index="${index}"]`);
            if (item) {
                item.innerHTML = '';
                const a = createPhotoSwipeLink(photo);

                const img = document.createElement('img');
                bindFallbackImage(img, photo);
                img.src = result.thumb || FALLBACK_IMAGE_URL;
                img.alt = new Date(result.timestamp * 1000).toLocaleString();

                a.appendChild(img);
                attachGridMetadataOverlay(a, photo, `local-${index}`);
                item.appendChild(a);
            }

        },
        onProgress: (status) => {
            const phase = status?.phase || 'thumb';
            const completed = Number(status?.completed || 0);
            const total = Number(status?.total || photos.length);

            if (phase === 'metadata') {
                if (progress) {
                    progress.textContent = `正在提取元数据 ${completed} / ${total}`;
                }
                if (completed >= total) {
                    persistMetadataSnapshot().then(() => {
                        setGlobalStatus('processing', '元数据提取完成，开始生成缩略图');
                        if (!hasLocalThumbWork) {
                            finishProcessingProtection();
                        }
                    }).catch(error => {
                        finishProcessingProtection();
                        setGlobalStatus('error', '元数据保存失败');
                        console.error('元数据保存失败:', error);
                    });
                }
                return;
            }

            processedCount = alreadyProcessed + completed;
            if (progress) {
                if (processedCount >= photos.length) {
                    photos.sort((a, b) => b.timestamp - a.timestamp);
                    progress.textContent = `全部 ${photos.length} 张照片处理完成`;
                    progress.style.display = 'none';
                    finishProcessingProtection();
                    finalizeTimeViewRender();
                    persistAutoGeneratedCache().catch(error => {
                        finishProcessingProtection();
                        setGlobalStatus('error', '自动保存缓存失败');
                        console.error('自动保存缓存失败:', error);
                    });
                } else {
                    progress.textContent = `正在生成缩略图 ${processedCount} / ${photos.length}`;
                }
            }
        },
    });

    const fragment = document.createDocumentFragment();

    filteredEntries.forEach(({ photo, originalIndex }) => {
        const item = document.createElement('div');
        item.className = 'local-grid-item';
        item.dataset.index = String(originalIndex);

        if (photo._processed && photo.thumb) {
            const a = createPhotoSwipeLink(photo);

            const img = document.createElement('img');
            bindFallbackImage(img, photo);
            img.src = getPhotoThumbSrc(photo) || FALLBACK_IMAGE_URL;
            img.alt = new Date(photo.timestamp * 1000).toLocaleString();

            a.appendChild(img);
            attachGridMetadataOverlay(a, photo, `local-${originalIndex}`);
            item.appendChild(a);
        } else {
            const placeholder = document.createElement('div');
            placeholder.className = 'local-placeholder';
            item.appendChild(placeholder);

            lazyProcessor.observe(item, originalIndex, photo._fileEntry);
        }

        fragment.appendChild(item);
    });

    grid.appendChild(fragment);

}

function initPhotoSwipe() {
    const lightbox = new PhotoSwipeLightbox({
        gallery: 'body',
        children: 'a.pswp-link',
        pswpModule: () => import('https://unpkg.com/photoswipe@5.4.3/dist/photoswipe.esm.js'),
        paddingFn: () => ({ top: 24, bottom: 24, left: 24, right: 24 })
    });
    bindPhotoSwipeSharedEvents(lightbox);

    photoSwipeCollectionLightbox = new PhotoSwipeLightbox({
        dataSource: [],
        pswpModule: () => import('https://unpkg.com/photoswipe@5.4.3/dist/photoswipe.esm.js'),
        paddingFn: () => ({ top: 24, bottom: 24, left: 24, right: 24 })
    });
    bindPhotoSwipeSharedEvents(photoSwipeCollectionLightbox);

    lightbox.init();
    photoSwipeCollectionLightbox.init();
}

// Tab 切换逻辑
function initTabs() {
    const tabs = document.querySelectorAll('.tab-btn');
    const sections = document.querySelectorAll('.view-section');
    const navTabs = document.querySelector('.nav-tabs');
    const navLedPanel = navTabs?.querySelector('.nav-tabs-led') || null;
    const navLedState = {
        columns: 32,
        rows: 4,
        cells: [],
        signature: '',
        jitterSeed: Math.random(),
        patternCase: 0,
        patternProfile: null
    };

    const navLedPatternProfiles = [
        {
            wave: 'sin',
            columnFrequency: 12.9898,
            rowFrequency: 78.233,
            offsetFrequency: 1,
            amplitude: 43758.5453,
            seedJitter: 0.12,
            biasJitter: 0.11,
            shapeJitter: 0.11,
            edgeNoiseX: 0.28,
            edgeNoiseY: 0.2,
            radiusXScale: 1.16,
            radiusXPanelScale: 0.25,
            radiusYScale: 0.82,
            activationBase: 0.485,
            activationDistanceScale: 0.22,
            activationRowScale: 0.05,
            softTrailThreshold: 0.14,
            softTrailStrength: 0.34,
            energyScale: 0.78,
            alphaScale: 0.68
        },
        {
            wave: 'sin',
            columnFrequency: 9.417,
            rowFrequency: 56.271,
            offsetFrequency: 1.08,
            amplitude: 28634.6345,
            seedJitter: 0.11,
            biasJitter: 0.1,
            shapeJitter: 0.13,
            edgeNoiseX: 0.3,
            edgeNoiseY: 0.22,
            radiusXScale: 1.18,
            radiusXPanelScale: 0.255,
            radiusYScale: 0.84,
            activationBase: 0.49,
            activationDistanceScale: 0.215,
            activationRowScale: 0.05,
            softTrailThreshold: 0.15,
            softTrailStrength: 0.35,
            energyScale: 0.77,
            alphaScale: 0.67
        },
        {
            wave: 'cos',
            columnFrequency: 10.982,
            rowFrequency: 61.843,
            offsetFrequency: 0.92,
            amplitude: 17317.1239,
            seedJitter: 0.13,
            biasJitter: 0.12,
            shapeJitter: 0.1,
            edgeNoiseX: 0.27,
            edgeNoiseY: 0.21,
            radiusXScale: 1.17,
            radiusXPanelScale: 0.252,
            radiusYScale: 0.83,
            activationBase: 0.487,
            activationDistanceScale: 0.225,
            activationRowScale: 0.048,
            softTrailThreshold: 0.145,
            softTrailStrength: 0.33,
            energyScale: 0.785,
            alphaScale: 0.69
        }
    ];

    const createSeededValue = (column, row, offset = 0, profile = navLedPatternProfiles[0]) => {
        const wave = profile.wave === 'cos' ? Math.cos : Math.sin;
        const raw = wave(
            (column + 1) * profile.columnFrequency
            + (row + 1) * profile.rowFrequency
            + offset * profile.offsetFrequency
        ) * profile.amplitude;
        return raw - Math.floor(raw);
    };

    const ensureNavLedGrid = () => {
        if (!navTabs || !navLedPanel) {
            return;
        }

        const width = Math.max(navTabs.clientWidth - 20, 0);
        const columns = Math.max(24, Math.min(40, Math.round(width / 14)));
        const rows = 4;
        const signature = `${columns}x${rows}`;

        if (navLedState.signature === signature) {
            return;
        }

        navLedState.signature = signature;
        navLedState.columns = columns;
        navLedState.rows = rows;
        navLedState.cells = [];
        navLedState.jitterSeed = Math.random();
        navLedState.patternCase = Math.floor(Math.random() * 3);
        navLedState.patternProfile = navLedPatternProfiles[navLedState.patternCase] || navLedPatternProfiles[0];
        navLedPanel.innerHTML = '';
        navLedPanel.style.setProperty('--nav-led-cols', String(columns));
        navLedPanel.style.setProperty('--nav-led-rows', String(rows));

        const fragment = document.createDocumentFragment();

        for (let row = 0; row < rows; row += 1) {
            for (let column = 0; column < columns; column += 1) {
                const cell = document.createElement('span');
                const jitterBase = navLedState.jitterSeed * 97.13;
                const profile = navLedState.patternProfile || navLedPatternProfiles[0];
                const seed = Math.min(1, Math.max(0, createSeededValue(column, row, 0, profile) + ((createSeededValue(column, row, jitterBase, profile) - 0.5) * profile.seedJitter)));
                const bias = Math.min(1, Math.max(0, createSeededValue(column + 17, row + 11, 0, profile) + ((createSeededValue(column + 17, row + 11, jitterBase + 19.7, profile) - 0.5) * profile.biasJitter)));
                const shape = Math.min(1, Math.max(0, createSeededValue(column + 37, row + 23, 0, profile) + ((createSeededValue(column + 37, row + 23, jitterBase + 41.3, profile) - 0.5) * profile.shapeJitter)));
                cell.className = 'nav-led-cell';
                cell.style.setProperty('--led-base', (0.01 + bias * 0.02).toFixed(3));
                cell.style.setProperty('--led-alpha', '0');
                cell.style.setProperty('--led-energy', '0');
                fragment.appendChild(cell);
                navLedState.cells.push({ element: cell, column, row, seed, bias, shape });
            }
        }

        navLedPanel.appendChild(fragment);
    };

    const updateNavLedCells = () => {
        if (!navTabs || !navLedPanel) {
            return;
        }

        ensureNavLedGrid();

        const activeTab = navTabs.querySelector('.tab-btn.active');
        if (!activeTab || !navLedState.cells.length) {
            navTabs.style.removeProperty('--nav-led-active-x');
            navLedState.cells.forEach(({ element }) => {
                element.style.setProperty('--led-alpha', '0');
                element.style.setProperty('--led-energy', '0');
            });
            return;
        }

        const navRect = navTabs.getBoundingClientRect();
        const panelRect = navLedPanel.getBoundingClientRect();
        const activeRect = activeTab.getBoundingClientRect();
        if (!navRect.width || !panelRect.width || !panelRect.height) {
            return;
        }

        const activeCenter = activeRect.left + activeRect.width / 2 - navRect.left;
        const activeCenterPercent = (activeCenter / navRect.width) * 100;
        navTabs.style.setProperty('--nav-led-active-x', `${activeCenterPercent.toFixed(2)}%`);

        const localCenterX = activeRect.left + activeRect.width / 2 - panelRect.left;
        const localCenterY = panelRect.height * 0.5;
        const cellWidth = panelRect.width / navLedState.columns;
        const cellHeight = panelRect.height / navLedState.rows;
        const profile = navLedState.patternProfile || navLedPatternProfiles[0];
        const activeCenterRatio = navRect.width > 0 ? activeCenter / navRect.width : 0.5;
        const edgeDistance = Math.abs(activeCenterRatio - 0.5) * 2;
        const edgeBoost = edgeDistance * 0.08;
        const radiusX = Math.max(activeRect.width * (profile.radiusXScale + edgeBoost), cellWidth * 9.8, panelRect.width * (profile.radiusXPanelScale + edgeBoost * 0.55));
        const radiusY = Math.max(cellHeight * 3.2, panelRect.height * profile.radiusYScale);

        navLedState.cells.forEach(({ element, column, row, seed, bias, shape }) => {
            const cellCenterX = (column + 0.5) * cellWidth;
            const cellCenterY = (row + 0.5) * cellHeight;
            const dx = (cellCenterX - localCenterX) / radiusX;
            const dy = (cellCenterY - localCenterY) / radiusY;
            const edgeNoiseX = (shape - 0.5) * profile.edgeNoiseX;
            const edgeNoiseY = (bias - 0.5) * profile.edgeNoiseY;
            const noisyDx = dx + edgeNoiseX;
            const noisyDy = dy + edgeNoiseY;
            const irregularDistance = Math.sqrt(noisyDx * noisyDx + noisyDy * noisyDy);
            const distanceFade = Math.max(0, 1 - irregularDistance);
            const shaped = distanceFade > 0 ? distanceFade * distanceFade * (1.12 + bias * 0.36) : 0;
            const rowBias = row / Math.max(1, navLedState.rows - 1);
            const activationThreshold = profile.activationBase + irregularDistance * profile.activationDistanceScale + rowBias * profile.activationRowScale;
            const sparkleGate = seed > activationThreshold ? 1 : 0;
            const softTrail = seed > activationThreshold - profile.softTrailThreshold ? profile.softTrailStrength : 0;
            const energy = Math.max(0, Math.min(1, shaped * (sparkleGate + softTrail) * (profile.energyScale + shape * 0.2)));
            const alpha = energy > 0.015 ? Math.min(1, (energy * (0.32 + seed * 0.4) + energy * energy * 0.16) * profile.alphaScale) : 0;

            element.style.setProperty('--led-alpha', alpha.toFixed(3));
            element.style.setProperty('--led-energy', energy.toFixed(3));
        });
    };

    const activateTab = async (targetId, options = {}) => {
        const normalizedTargetId = VIEW_ROUTE_MAP[targetId] ? targetId : 'view-home';
        const route = VIEW_ROUTE_MAP[normalizedTargetId] || 'home';
        const shouldSyncHistory = options.syncHistory !== false;

        tabs.forEach(tab => {
            tab.classList.toggle('active', tab.getAttribute('data-target') === normalizedTargetId);
        });

        updateNavLedCells();

        sections.forEach(sec => {
            sec.classList.toggle('active', sec.id === normalizedTargetId);
        });

        if (shouldSyncHistory) {
            const nextUrl = buildRouteUrl(route);
            if (nextUrl !== window.location.href) {
                window.history.pushState({ route }, '', nextUrl);
            }
        }

        if (normalizedTargetId === 'view-map') {
            if (!mapInstance) {
                initMapView();
            } else {
                if (localDataDirty) {
                    refreshMapView();
                }
                mapInstance.invalidateSize();
            }
            return;
        }

        if (normalizedTargetId === 'view-welcome') {
            bindWelcomeInteractions();
            return;
        }

        if (normalizedTargetId === 'view-home') {
            await renderHomeDashboard(getFilteredPhotos());
            return;
        }

        if (normalizedTargetId === 'view-journey' && refreshJourneyView && localDataDirty) {
            await refreshJourneyView();
            clearLocalDataDirty();
        }
    };

    window.activateAppTab = activateTab;

    tabs.forEach(tab => {
        tab.addEventListener('click', async () => {
            const targetId = tab.getAttribute('data-target');
            await activateTab(targetId);
        });
    });

    updateNavLedCells();
    window.addEventListener('resize', updateNavLedCells, { passive: true });

    window.addEventListener('hashchange', async () => {
        const route = getCurrentRouteFromLocation();
        await activateTab(ROUTE_VIEW_MAP[route] || 'view-home', { syncHistory: false });
    });

    const initialRoute = getCurrentRouteFromLocation();
    bindWelcomeInteractions();
    activateTab(ROUTE_VIEW_MAP[initialRoute] || 'view-home', { syncHistory: false });
}

// 视图 1: 渲染时间瀑布流 (Justified Layout)
function computeTimeLayoutGeometry(grid) {
    const filteredPhotos = getFilteredPhotos();
    const gridStyle = window.getComputedStyle(grid);
    const paddingLeft = parseFloat(gridStyle.paddingLeft) || 0;
    const paddingRight = parseFloat(gridStyle.paddingRight) || 0;
    const inputSizes = filteredPhotos.map(p => ({ width: p.width || 400, height: p.height || 400 }));
    const containerWidth = Math.max(0, (grid.clientWidth || (window.innerWidth - 100)) - paddingLeft - paddingRight);
    const jl = window.justifiedLayout || (window.require && window.require('justified-layout'));
    return jl(inputSizes, {
        containerWidth: containerWidth,
        targetRowHeight: 200,
        boxSpacing: 10,
        containerPadding: 0
    });
}

function renderTimeGridOnly() {
    const grid = document.getElementById('photo-grid');
    const filteredPhotos = getFilteredPhotos();
    grid.innerHTML = '';
    updateTimeFilterSummary(filteredPhotos);

    if (filteredPhotos.length === 0) {
        grid.style.height = '';
        showTimeFilterEmptyState(grid);
        return;
    }

    const layoutGeometry = computeTimeLayoutGeometry(grid);
    setTimeGridVisibleRangeCache(grid, layoutGeometry.boxes, filteredPhotos);
    grid.style.height = layoutGeometry.containerHeight + 'px';

    const fragment = document.createDocumentFragment();
    filteredPhotos.forEach((photo, i) => {
        const box = layoutGeometry.boxes[i];
        const date = new Date(photo.timestamp * 1000);

        const a = createPhotoSwipeLink(photo);

        a.style.width = box.width + 'px';
        a.style.height = box.height + 'px';
        a.style.top = box.top + 'px';
        a.style.left = box.left + 'px';
        a.dataset.timestamp = String(photo.timestamp || '');

        const img = document.createElement('img');
        bindFallbackImage(img, photo);
        img.src = getPhotoThumbSrc(photo) || FALLBACK_IMAGE_URL;
        img.loading = 'lazy';
        img.alt = date.toLocaleString();
        img.title = img.alt;

        a.appendChild(img);
        a._photoData = photo;
        attachGridMetadataOverlay(a, photo, `grid-${i}-${photo.id || photo.raw || ''}`);
        fragment.appendChild(a);
    });
    grid.appendChild(fragment);
    refreshTimeFilterVisibleRange();
}

function getTimelineAnchorTop(boxTop) {
    return Math.max(0, Number(boxTop) || 0);
}

function getTimelineViewportAnchor(viewTime) {
    const timelineTop = getTimelineFixedTop();
    return (viewTime?.scrollTop || 0) + timelineTop;
}

function scrollTimeViewToTimelineTop(viewTime, top, behavior = 'smooth') {
    const targetTop = Math.max(0, (Number(top) || 0) - getTimelineFixedTop());
    viewTime?.scrollTo({ top: targetTop, behavior });
}

function getTimelineNodes(timeline) {
    return Array.from(timeline?.children || []);
}

function getActiveTimelineNode(nodes, viewportAnchor) {
    for (let i = nodes.length - 1; i >= 0; i--) {
        if (viewportAnchor >= parseFloat(nodes[i].dataset.top)) {
            return nodes[i];
        }
    }
    return null;
}

function getTimelineCenterNode(timeline, nodes) {
    const timelineCenter = (timeline?.scrollTop || 0) + (timeline?.clientHeight || 0) / 2;
    let closestNode = null;
    let closestDistance = Number.POSITIVE_INFINITY;

    nodes.forEach(node => {
        if (!node.classList.contains('month')) return;
        const nodeCenter = node.offsetTop + node.offsetHeight / 2;
        const distance = Math.abs(nodeCenter - timelineCenter);
        if (distance < closestDistance) {
            closestDistance = distance;
            closestNode = node;
        }
    });

    return closestNode;
}

function syncTimelineActiveState(timeline, activeNode, nodes = getTimelineNodes(timeline)) {
    nodes.forEach(node => node.classList.toggle('active', node === activeNode));
    if (!activeNode) return;

    const activeCenter = activeNode.offsetTop + activeNode.offsetHeight / 2;
    const timelineCenter = timeline.clientHeight / 2;
    const nextScrollTop = Math.max(0, activeCenter - timelineCenter);
    if (timeline._scrollFrame) {
        cancelAnimationFrame(timeline._scrollFrame);
    }
    timeline._scrollFrame = requestAnimationFrame(() => {
        timeline.scrollTo({ top: nextScrollTop, behavior: 'smooth' });
    });
}

function scheduleTimelineManualSnap(timeline, callback, delay = 120) {
    clearTimeout(timeline?._manualSnapTimer);
    timeline._manualSnapTimer = setTimeout(callback, delay);
}

function freezeTimelineSync(viewTime, duration = 260) {
    viewTime._timeTimelineSyncLockedUntil = performance.now() + duration;
}

function getTimelineSnapLockDuration(viewTime, targetTop) {
    const targetScrollTop = Math.max(0, (Number(targetTop) || 0) - getTimelineFixedTop());
    const distance = Math.abs((viewTime?.scrollTop || 0) - targetScrollTop);
    return Math.max(320, Math.min(720, 260 + distance * 0.18));
}

function snapTimelineFromManualInput(timeline, viewTime) {
    scheduleTimelineManualSnap(timeline, () => {
        const nodes = getTimelineNodes(timeline);
        const closestMonthNode = getTimelineCenterNode(timeline, nodes);
        if (!closestMonthNode) return;
        freezeTimelineSync(viewTime, getTimelineSnapLockDuration(viewTime, closestMonthNode.dataset.top));
        syncTimelineActiveState(timeline, closestMonthNode, nodes);
        scrollTimeViewToTimelineTop(viewTime, closestMonthNode.dataset.top);
    });
}

function scheduleTimelineActiveStateSync(timeline, viewTime, nodes) {
    if (!timeline || !viewTime) return;
    if (timeline._activeStateFrame) {
        return;
    }
    timeline._activeStateFrame = requestAnimationFrame(() => {
        timeline._activeStateFrame = 0;
        if ((viewTime._timeTimelineSyncLockedUntil || 0) > performance.now()) {
            return;
        }
        const viewportAnchor = getTimelineViewportAnchor(viewTime);
        const activeNode = getActiveTimelineNode(nodes, viewportAnchor);
        syncTimelineActiveState(timeline, activeNode, nodes);
    });
}

function finalizeTimeViewRender() {
    const grid = document.getElementById('photo-grid');
    const timeline = document.getElementById('timeline');
    const filteredPhotos = getFilteredPhotos();
    grid.className = 'photo-grid';
    grid.style.height = '';
    resetTimeline(timeline);
    syncTimeFilterControls();
    updateTimeFilterOffset();

    renderTimeGridOnly();

    if (filteredPhotos.length === 0) {
        updateTimeFilterVisibleRangeLabel('');
        return;
    }

    const layoutGeometry = computeTimeLayoutGeometry(grid);
    let currentYear = '';
    let currentMonth = '';
    const timelineNodes = [];

    filteredPhotos.forEach((photo, i) => {
        const box = layoutGeometry.boxes[i];
        const date = new Date(photo.timestamp * 1000);
        const year = date.getFullYear();
        const month = date.getMonth() + 1;
        const anchorTop = getTimelineAnchorTop(box.top);

        if (year !== currentYear) {
            currentYear = year;
            currentMonth = '';
            timelineNodes.push({ type: 'year', text: year, top: anchorTop });
        }
        if (month !== currentMonth) {
            currentMonth = month;
            timelineNodes.push({ type: 'month', text: `${month}月`, top: anchorTop });
        }
    });

    const timelineFragment = document.createDocumentFragment();
    timelineNodes.forEach(node => {
        const div = document.createElement('div');
        div.className = `timeline-node ${node.type}`;
        div.textContent = node.text;
        div.dataset.top = node.top;
        div.onclick = () => {
            const viewTime = document.getElementById('view-time');
            clearTimeout(timeline._manualSnapTimer);
            scrollTimeViewToTimelineTop(viewTime, node.top);
        };
        timelineFragment.appendChild(div);
    });
    timeline.appendChild(timelineFragment);
    showTimeline(timeline);
    const timelineNodeElements = getTimelineNodes(timeline);

    const viewTime = document.getElementById('view-time');
    if (viewTime._timeTimelineScroll) {
        viewTime.removeEventListener('scroll', viewTime._timeTimelineScroll);
    }
    if (viewTime._timeTimelineSnapTimer) {
        clearTimeout(viewTime._timeTimelineSnapTimer);
    }
    viewTime._timeTimelineSyncLockedUntil = 0;
    clearTimeout(timeline._manualSnapTimer);
    if (timeline._manualSnapWheel) {
        timeline.removeEventListener('wheel', timeline._manualSnapWheel);
    }
    if (timeline._manualSnapTouchStart) {
        timeline.removeEventListener('touchstart', timeline._manualSnapTouchStart);
    }
    if (timeline._manualSnapPointerDown) {
        timeline.removeEventListener('pointerdown', timeline._manualSnapPointerDown);
    }
    timeline._manualSnapWheel = () => snapTimelineFromManualInput(timeline, viewTime);
    timeline._manualSnapTouchStart = () => snapTimelineFromManualInput(timeline, viewTime);
    timeline._manualSnapPointerDown = event => {
        if (event.pointerType !== 'mouse') return;
        snapTimelineFromManualInput(timeline, viewTime);
    };
    timeline.addEventListener('wheel', timeline._manualSnapWheel, { passive: true });
    timeline.addEventListener('touchstart', timeline._manualSnapTouchStart, { passive: true });
    timeline.addEventListener('pointerdown', timeline._manualSnapPointerDown, { passive: true });

    const onScroll = () => {
        scheduleTimelineActiveStateSync(timeline, viewTime, timelineNodeElements);
    };
    viewTime._timeTimelineScroll = onScroll;
    viewTime.addEventListener('scroll', onScroll);
    onScroll();
    refreshTimeFilterVisibleRange();
}

function renderTimeView() {
    document.getElementById('photo-grid')?.classList.remove('photo-grid--welcome');
    finalizeTimeViewRender();
}

// 监听窗口大小改变重新计算布局
let resizeTimer;
window.addEventListener('resize', () => {
    if (document.getElementById('view-time').classList.contains('active') && !isLocalMode) {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(renderTimeView, 200);
    }
});

// 刷新按钮状态更新
function refreshMapView() {
    if (!mapInstance) {
        initMapView();
        return;
    }
    // 重新加载 Supercluster 数据
    const Supercluster = window.supercluster || window.Supercluster;
    const photosWithGps = getPhotosWithMapCoordinate();
    clusterIndex = new Supercluster({ radius: 140, maxZoom: 16 });
    clusterIndex.load(photosWithGps.map(({ photo, coordinate }) => ({
        type: 'Feature',
        properties: { cluster: false, photo },
        geometry: { type: 'Point', coordinates: [coordinate.lon, coordinate.lat] }
    })));
    updateClusters();
    mapRenderedCount = photosWithGps.length;

    const journeyGpsCount = photos.filter(p => p.lat !== null && p.lon !== null).length;
    if (journeyRenderedCount >= journeyGpsCount) {
        clearLocalDataDirty();
    }
}

// 初始化地图视图 (Supercluster)
function initMapView() {
    const photosWithGps = getPhotosWithMapCoordinate();
    ensureLeafletDefaultMarkerIcons();

    const center = photosWithGps.length > 0
        ? [photosWithGps[0].coordinate.lat, photosWithGps[0].coordinate.lon]
        : [39.9042, 116.4074];

    const tileOpts = { subdomains: ['1', '2', '3', '4'], attribution: '&copy; 高德地图' };
    const makeTile = (base, style) => L.tileLayer(`https://${base}{s}.is.autonavi.com/appmaptile?${style}&x={x}&y={y}&z={z}`, tileOpts);

    const normalMap = makeTile('webrd0', 'lang=zh_cn&size=1&scale=1&style=8');
    const satelliteMap = makeTile('webst0', 'style=6');
    const satelliteWithLabel = L.layerGroup([satelliteMap, makeTile('webst0', 'style=8')]);

    mapInstance = L.map('map-container', { center, zoom: 4, layers: [normalMap] });

    L.control.layers({
        "标准街道图": normalMap,
        "纯卫星图": satelliteMap,
        "卫星图(含路网)": satelliteWithLabel
    }, null, { position: 'topleft' }).addTo(mapInstance);

    const Supercluster = window.supercluster || window.Supercluster;
    clusterIndex = new Supercluster({ radius: 140, maxZoom: 16 });
    clusterIndex.load(photosWithGps.map(({ photo, coordinate }) => ({
        type: 'Feature',
        properties: { cluster: false, photo },
        geometry: { type: 'Point', coordinates: [coordinate.lon, coordinate.lat] }
    })));

    markersLayer = L.layerGroup().addTo(mapInstance);
    mapInstance.on('moveend', updateClusters);
    mapInstance.on('click', async (event) => {
        if (!mapPickHomeState) return;

        const lat = event.latlng.lat;
        const lon = event.latlng.lng;
        if (mapPickHomeMarker && mapInstance) {
            mapInstance.removeLayer(mapPickHomeMarker);
        }
        mapPickHomeMarker = L.marker([lat, lon], {
            riseOnHover: true,
            riseOffset: 4000,
            keyboard: false,
            zIndexOffset: 4000
        }).addTo(mapInstance);

        const markerLeafletElement = mapPickHomeMarker?.getElement?.();
        if (markerLeafletElement) {
            markerLeafletElement.classList.add('map-pick-home-marker');
        }

        mapInstance.panTo([lat, lon], {
            animate: true,
            duration: 0.25
        });

        const markerIcon = mapPickHomeMarker?.options?.icon;
        const markerElement = mapPickHomeMarker?.getElement?.() || null;
        console.log('[map-pick-home] marker created', {
            lat,
            lon,
            iconOptions: markerIcon?.options || null,
            markerElement,
            markerPaneHtml: document.querySelector('.leaflet-marker-pane')?.innerHTML || null
        });

        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        console.log('[map-pick-home] before confirm', {
            markerElementAfterFrames: mapPickHomeMarker?.getElement?.() || null,
            markerPaneHtmlAfterFrames: document.querySelector('.leaflet-marker-pane')?.innerHTML || null
        });
        showMapPickHomeConfirmBanner(lat, lon, async () => {
            const homeRadiusKm = parseInt(document.getElementById('home-radius-slider')?.value || '0', 10);
            const rawHomeCoordinate = convertGcj02ToWgs84Approx(lat, lon);
            const rawLat = rawHomeCoordinate.lat;
            const rawLon = rawHomeCoordinate.lon;
            const cachedCityName = findNearbyCachedCityName(rawLat, rawLon, homeRadiusKm);
            const cityName = normalizeCityName(
                cachedCityName || await getCityName(rawLat, rawLon, { cacheGroup: 'cityCache' })
            );
            const nearbyPhotoCount = countPhotosNearHome(rawLat, rawLon, homeRadiusKm);
            const nextHome = createCityGroup({
                lat: rawLat,
                lon: rawLon,
                cityName,
                count: nearbyPhotoCount,
                radiusKm: 0,
                coordinates: [{ lat: rawLat, lon: rawLon, count: nearbyPhotoCount }],
            });

            appConfig.journey.manualSelectedHome = nextHome;
            homeCandidates = ensureManualHomeCandidate(homeCandidates, nextHome);
            selectedHome = nextHome;

            const returnTab = mapPickHomeState?.returnTab || 'view-journey';
            mapPickHomeState = null;
            if (mapPickHomeMarker && mapInstance) {
                mapInstance.removeLayer(mapPickHomeMarker);
                mapPickHomeMarker = null;
            }
            hideMapPickHomeBanner();

            if (typeof refreshJourneyView === 'function') {
                await refreshJourneyView();
            }
            if (typeof persistJourneyConfig === 'function') {
                try {
                    await persistJourneyConfig();
                    setJourneySaveStatus('saved', '已自动保存');
                } catch (err) {
                    setJourneySaveStatus('error', '自动保存失败');
                    console.error('手动家点保存失败:', err);
                }
            }
            if (typeof window.activateAppTab === 'function') {
                await window.activateAppTab(returnTab);
            }
        }, async () => {
            if (mapPickHomeMarker && mapInstance) {
                mapInstance.removeLayer(mapPickHomeMarker);
                mapPickHomeMarker = null;
            }
            showMapPickHomeBanner('点击地图重新选择家的位置，确认后将返回旅程页；取消则直接返回。', () => {
                cancelMapPickHome();
            });
        });
        return;
    });
    updateClusters();
    mapRenderedCount = photosWithGps.length;

    const journeyGpsCount = photos.filter(p => p.lat !== null && p.lon !== null).length;
    if (journeyRenderedCount >= journeyGpsCount) {
        clearLocalDataDirty();
    }
}

function updateClusters() {
    if (!mapInstance || !clusterIndex) return;

    const bounds = mapInstance.getBounds();
    const bbox = [bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()];
    const zoom = mapInstance.getZoom();

    const clusters = mergeNearbyVisibleClusters(clusterIndex.getClusters(bbox, zoom), zoom);

    markersLayer.clearLayers();

    clusters.forEach(cluster => {
        const [lon, lat] = cluster.geometry.coordinates;
        const isCluster = cluster.properties.cluster;

        if (isCluster) {
            const count = cluster.properties.point_count;
            const clusterPhotos = getClusterPhotos(cluster);
            const thumbSrc = clusterPhotos.length > 0 ? getPhotoThumbSrc(clusterPhotos[0]) : '';
            const countBadge = count > 1 ? `<span class="map-pin-count">${count}</span>` : '';
            const icon = L.divIcon({
                html: `<div class="map-photo-pin-shell"><div class="map-photo-pin" style="background-image:url('${thumbSrc}')">${countBadge}</div></div>`,
                className: 'map-photo-pin-icon',
                iconSize: [MAP_PIN_ICON_SIZE, MAP_PIN_ICON_SIZE + MAP_PIN_POINTER_HEIGHT],
                iconAnchor: [MAP_PIN_ICON_SIZE / 2, MAP_PIN_ICON_SIZE + MAP_PIN_POINTER_HEIGHT]
            });
            const marker = L.marker([lat, lon], { icon });
            marker.on('click', () => {
                openMapClusterModal(clusterPhotos);
            });
            markersLayer.addLayer(marker);
        } else {
            const photo = cluster.properties.photo;
            const icon = L.divIcon({
                html: `<div class="map-photo-pin-shell"><div class="map-photo-pin" style="background-image:url('${getPhotoThumbSrc(photo)}')"></div></div>`,
                className: 'map-photo-pin-icon',
                iconSize: [MAP_PIN_ICON_SIZE, MAP_PIN_ICON_SIZE + MAP_PIN_POINTER_HEIGHT],
                iconAnchor: [MAP_PIN_ICON_SIZE / 2, MAP_PIN_ICON_SIZE + MAP_PIN_POINTER_HEIGHT]
            });
            const marker = L.marker([lat, lon], { icon });
            marker.on('click', () => {
                openMapClusterModal([photo]);
            });
            markersLayer.addLayer(marker);
        }
    });
}

function mergeNearbyVisibleClusters(clusters, zoom) {
    if (!mapInstance || !Array.isArray(clusters) || clusters.length <= 1) return clusters;
    if (zoom < MAP_PIN_SPLIT_MIN_ZOOM) return clusters;

    const merged = [];
    const consumed = new Set();

    for (let index = 0; index < clusters.length; index += 1) {
        if (consumed.has(index)) continue;

        const group = [clusters[index]];
        const queue = [index];
        consumed.add(index);

        while (queue.length > 0) {
            const currentIndex = queue.pop();
            const currentCluster = clusters[currentIndex];

            for (let candidateIndex = 0; candidateIndex < clusters.length; candidateIndex += 1) {
                if (consumed.has(candidateIndex)) continue;
                if (!shouldPreventMarkerSplit(currentCluster, clusters[candidateIndex])) continue;
                consumed.add(candidateIndex);
                queue.push(candidateIndex);
                group.push(clusters[candidateIndex]);
            }
        }

        merged.push(group.length === 1 ? group[0] : createMergedMapCluster(group));
    }

    return merged;
}

function shouldPreventMarkerSplit(leftCluster, rightCluster) {
    const leftPoint = getClusterLayerPoint(leftCluster);
    const rightPoint = getClusterLayerPoint(rightCluster);
    if (!leftPoint || !rightPoint) return false;
    return leftPoint.distanceTo(rightPoint) < MAP_PIN_MIN_SPLIT_DISTANCE_PX;
}

function getClusterLayerPoint(cluster) {
    const lon = cluster?.geometry?.coordinates?.[0];
    const lat = cluster?.geometry?.coordinates?.[1];
    if (lat == null || lon == null || !mapInstance) return null;
    return mapInstance.latLngToLayerPoint([lat, lon]);
}

function convertGcj02ToWgs84Approx(lat, lon) {
    const gcjCoordinate = convertWgs84ToGcj02(lat, lon);
    return {
        lat: lat * 2 - gcjCoordinate.lat,
        lon: lon * 2 - gcjCoordinate.lon,
    };
}

function createMergedMapCluster(group) {
    const photos = [];
    let lonSum = 0;
    let latSum = 0;

    group.forEach((cluster) => {
        const [lon, lat] = cluster.geometry.coordinates;
        const clusterPhotos = getClusterPhotos(cluster);
        clusterPhotos.forEach(photo => photos.push(photo));
        lonSum += lon * clusterPhotos.length;
        latSum += lat * clusterPhotos.length;
    });

    const safePhotos = photos.filter(Boolean);
    const photoCount = safePhotos.length;
    const fallbackCluster = group[0];
    const centerLon = photoCount > 0 ? lonSum / photoCount : fallbackCluster.geometry.coordinates[0];
    const centerLat = photoCount > 0 ? latSum / photoCount : fallbackCluster.geometry.coordinates[1];

    return {
        type: 'Feature',
        geometry: {
            type: 'Point',
            coordinates: [centerLon, centerLat]
        },
        properties: {
            cluster: true,
            cluster_id: `merged:${safePhotos.map(photo => photo?.id || photo?.raw || '').join('|')}`,
            point_count: photoCount,
            point_count_abbreviated: String(photoCount),
            mergedPhotos: safePhotos,
        }
    };
}

function getClusterPhotos(cluster) {
    if (!cluster?.properties) return [];
    if (Array.isArray(cluster.properties.mergedPhotos)) {
        return cluster.properties.mergedPhotos;
    }
    if (cluster.properties.cluster) {
        return clusterIndex.getLeaves(cluster.properties.cluster_id, Infinity).map(item => item.properties.photo);
    }
    return [cluster.properties.photo].filter(Boolean);
}

function bindModalEscapeToClose(overlay, close) {
    if (!overlay || typeof close !== 'function') return () => { };

    const onKeyDown = (event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        close();
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
        document.removeEventListener('keydown', onKeyDown);
    };
}

// 地图图钉浮窗：显示聚合点内的所有照片（单张时直接打开原图）
function openMapClusterModal(clusterPhotos) {
    if (clusterPhotos.length === 1) {
        openPhotoSwipeCollection(clusterPhotos, 0);
        return;
    }

    const overlay = document.createElement('div');
    overlay.className = 'journey-modal-overlay';

    const modal = document.createElement('div');
    modal.className = 'journey-modal';

    // 头部
    const header = document.createElement('div');
    header.className = 'journey-modal-header';

    const titleEl = document.createElement('div');
    titleEl.className = 'journey-modal-title';
    titleEl.textContent = `共 ${clusterPhotos.length} 张照片`;

    const closeBtn = document.createElement('button');
    closeBtn.className = 'journey-modal-close';
    closeBtn.textContent = '✕';

    header.appendChild(titleEl);
    header.appendChild(closeBtn);
    modal.appendChild(header);

    // 照片网格
    const body = document.createElement('div');
    body.className = 'journey-modal-body';

    clusterPhotos.forEach((photo, index) => {
        const a = createPhotoSwipeLink(photo);

        const img = document.createElement('img');
        bindFallbackImage(img, photo);
        img.src = getPhotoThumbSrc(photo) || FALLBACK_IMAGE_URL;
        img.loading = 'lazy';

        a.appendChild(img);
        a.addEventListener('click', (event) => {
            event.preventDefault();
            openPhotoSwipeCollection(clusterPhotos, index);
        });
        body.appendChild(a);
    });

    modal.appendChild(body);
    overlay.appendChild(modal);
    document.body.appendChild(overlay);

    requestAnimationFrame(() => overlay.classList.add('active'));

    let cleanupEscapeBinding = () => { };
    const close = () => {
        cleanupEscapeBinding();
        cleanupEscapeBinding = () => { };
        overlay.classList.remove('active');
        overlay.addEventListener('transitionend', () => overlay.remove(), { once: true });
    };

    cleanupEscapeBinding = bindModalEscapeToClose(overlay, close);

    closeBtn.addEventListener('click', close);
    overlay.addEventListener('click', (e) => {
        if (e.target === overlay) close();
    });
}

// Haversine 公式计算两点距离 (公里)
function getDistance(lat1, lon1, lat2, lon2) {
    if (lat1 === null || lon1 === null || lat2 === null || lon2 === null) return 0;
    const R = 6371;
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
        Math.sin(dLon / 2) * Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
}

// 视图 3: 旅程视图逻辑

// 全局：推断出的"家"位置
let selectedHome = null; // { lat, lon }
let homeCandidates = []; // [{ lat, lon, count, cityName }]

function ensureManualHomeCandidate(candidates, manualHome) {
    if (!manualHome) return candidates;
    const normalizedManualHome = createCityGroup(manualHome);
    const nextCandidates = [...candidates];
    const existingIndex = nextCandidates.findIndex(candidate => areCoordinateGroupsEquivalent(candidate, normalizedManualHome));
    if (existingIndex >= 0) {
        nextCandidates[existingIndex] = normalizedManualHome;
    } else {
        nextCandidates.unshift(normalizedManualHome);
    }
    return nextCandidates;
}

function getJourneyConfigSnapshot() {
    const mergedCandidates = prepareHomeCandidatesForPersistence(homeCandidates);
    const cityGroups = [];
    const homeCandidateRefs = mergedCandidates.map(candidate => {
        const group = upsertCityGroup(cityGroups, candidate);
        return { groupId: group.id };
    });
    const selectedHomeGroup = selectedHome ? upsertCityGroup(cityGroups, selectedHome) : null;
    const manualSelectedHomeGroup = appConfig.journey.manualSelectedHome
        ? upsertCityGroup(cityGroups, appConfig.journey.manualSelectedHome)
        : null;
    return {
        params: getCurrentJourneyParams(),
        selectedHome: selectedHomeGroup ? { groupId: selectedHomeGroup.id } : null,
        manualSelectedHome: manualSelectedHomeGroup ? { groupId: manualSelectedHomeGroup.id } : null,
        homeCandidates: homeCandidateRefs,
        cityGroups,
        cityCache: [...appConfig.journey.cityCache],
        journeyCityCache: [...appConfig.journey.journeyCityCache],
    };
}

function getCurrentJourneyParams() {
    return {
        homeRadius: parseInt(document.getElementById('home-radius-slider').value, 10),
        minDist: parseInt(document.getElementById('min-dist-slider').value, 10),
        minDuration: parseInt(document.getElementById('min-duration-slider').value, 10),
        minPhotos: parseInt(document.getElementById('min-photos-slider').value, 10),
        maxGap: parseInt(document.getElementById('max-gap-slider').value, 10),
        homeLat: selectedHome ? selectedHome.lat : null,
        homeLon: selectedHome ? selectedHome.lon : null,
    };
}

function applyJourneyConfigToControls() {
    const params = appConfig.journey.params;
    if (!params) return;

    const setSliderValue = (id, value) => {
        if (value == null) return;
        const el = document.getElementById(id);
        if (el) el.value = String(value);
    };

    setSliderValue('home-radius-slider', params.homeRadius);
    setSliderValue('min-dist-slider', params.minDist);
    setSliderValue('min-duration-slider', params.minDuration);
    setSliderValue('min-photos-slider', params.minPhotos);
    setSliderValue('max-gap-slider', params.maxGap);
}

function findMatchingHomeCandidate(candidates, target) {
    if (!target) return -1;
    const normalizedTarget = normalizeHomeCandidate(target);
    return candidates.findIndex(candidate => areCoordinateGroupsEquivalent(candidate, normalizedTarget));
}

function createJourneyTitleCacheKey(photo, days) {
    const coordKey = normalizeCoordinateKey(photo?.lat, photo?.lon);
    if (!coordKey) return null;
    return `${coordKey}|${days}`;
}

function buildJourneyLocationProfile(journey) {
    const gpsPhotos = journey.filter(photo => photo.lat !== null && photo.lon !== null);
    if (gpsPhotos.length === 0) return null;

    const lat = computeMedian(gpsPhotos.map(photo => photo.lat));
    const lon = computeMedian(gpsPhotos.map(photo => photo.lon));
    const radiusKm = gpsPhotos.reduce((maxRadius, photo) => {
        return Math.max(maxRadius, getDistance(lat, lon, photo.lat, photo.lon));
    }, 0);

    return {
        lat,
        lon,
        radiusKm,
        photoCount: gpsPhotos.length,
    };
}

function countPhotosNearHome(lat, lon, radiusKm) {
    if (lat == null || lon == null) return 0;
    const effectiveRadiusKm = Math.max(0, Number(radiusKm) || 0);
    return photos.filter(photo => {
        if (photo.lat === null || photo.lon === null) return false;
        return getDistance(lat, lon, photo.lat, photo.lon) <= effectiveRadiusKm;
    }).length;
}

function findNearbyCachedCityName(lat, lon, radiusKm) {
    if (lat == null || lon == null) return null;
    const effectiveRadiusKm = Math.max(0, Number(radiusKm) || 0);
    const cityGroups = Array.isArray(appConfig.journey.cityGroups) ? appConfig.journey.cityGroups : [];
    let bestMatch = null;

    cityGroups.forEach(group => {
        const cityName = normalizeCityName(group?.cityName);
        if (!group || cityName === '未知地点') return;

        const coordinates = Array.isArray(group.coordinates) && group.coordinates.length > 0
            ? group.coordinates
            : [{ lat: group.lat, lon: group.lon, count: group.count || 0 }];

        coordinates.forEach(coord => {
            if (coord?.lat == null || coord?.lon == null) return;
            const distanceKm = getDistance(lat, lon, coord.lat, coord.lon);
            if (distanceKm > effectiveRadiusKm) return;
            if (!bestMatch || distanceKm < bestMatch.distanceKm) {
                bestMatch = { cityName, distanceKm };
            }
        });
    });

    return bestMatch?.cityName || null;
}

function createJourneyLocationCacheKey(locationProfile, days) {
    if (!locationProfile) return null;
    const coordKey = normalizeCoordinateKey(locationProfile.lat, locationProfile.lon);
    if (!coordKey) return null;
    const radiusKey = Number(locationProfile.radiusKm || 0).toFixed(1);
    return `${coordKey}|r${radiusKey}|${days}`;
}

function getJourneyRoutePoints(journey, minStepKm = 0.15) {
    const points = [];
    const effectiveMinStepKm = Math.max(0, Number(minStepKm) || 0);

    journey.forEach((photo) => {
        if (photo?.lat == null || photo?.lon == null) return;
        const point = { lat: Number(photo.lat), lon: Number(photo.lon) };
        if (!Number.isFinite(point.lat) || !Number.isFinite(point.lon)) return;
        const previous = points[points.length - 1];
        if (!previous || getDistance(previous.lat, previous.lon, point.lat, point.lon) >= effectiveMinStepKm) {
            points.push(point);
        }
    });

    return points;
}

function getJourneyCoordinatePoints(journey) {
    return journey.flatMap((photo) => {
        if (photo?.lat == null || photo?.lon == null) return [];
        const lat = Number(photo.lat);
        const lon = Number(photo.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) return [];
        return [{ lat, lon }];
    });
}

function getJourneyRouteDistanceKm(points) {
    if (!Array.isArray(points) || points.length < 2) return 0;

    let totalDistanceKm = 0;
    for (let index = 1; index < points.length; index += 1) {
        const previous = points[index - 1];
        const current = points[index];
        totalDistanceKm += getDistance(previous.lat, previous.lon, current.lat, current.lon);
    }
    return totalDistanceKm;
}

function formatJourneyRouteDistance(distanceKm) {
    if (!Number.isFinite(distanceKm) || distanceKm <= 0) return null;
    if (distanceKm < 1) {
        return `${Math.round(distanceKm * 1000)} m`;
    }
    if (distanceKm < 10) {
        return `${distanceKm.toFixed(1)} km`;
    }
    return `${Math.round(distanceKm)} km`;
}

function buildSinglePointRouteScatter(points, width, height) {
    const rawPoints = Array.isArray(points) && points.length > 0 ? points : [{ lat: 0, lon: 0 }];
    const centerLat = rawPoints.reduce((sum, point) => sum + point.lat, 0) / rawPoints.length;
    const centerLon = rawPoints.reduce((sum, point) => sum + point.lon, 0) / rawPoints.length;
    const offsets = rawPoints.map(point => ({
        dxKm: (point.lon - centerLon) * 111.32 * Math.cos(centerLat * Math.PI / 180),
        dyKm: (point.lat - centerLat) * 110.57,
    }));

    const maxOffsetKm = offsets.reduce((maxDistance, point) => {
        return Math.max(maxDistance, Math.hypot(point.dxKm, point.dyKm));
    }, 0);

    const centerX = width / 2;
    const centerY = height / 2;
    const rangeRadius = Math.min(width, height) * 0.7;
    const scatterRadius = rangeRadius * 0.96;
    const scale = maxOffsetKm > 0 ? scatterRadius / maxOffsetKm : 1;

    return {
        centerX,
        centerY,
        radius: rangeRadius,
        radiusKm: maxOffsetKm > 0 ? maxOffsetKm / 0.96 : 0,
        points: offsets.map((point, index) => ({
            x: centerX + point.dxKm * scale,
            y: centerY - point.dyKm * scale,
            r: index === rawPoints.length - 1 ? 3.6 : 2.8,
            opacity: index === rawPoints.length - 1 ? 0.68 : 0.38,
        })),
    };
}

function projectJourneyRoutePoints(points, options = {}) {
    const width = Math.max(1, Number(options.width) || 220);
    const height = Math.max(1, Number(options.height) || 84);
    const padding = Math.max(0, Number(options.padding) || 10);

    if (!Array.isArray(points) || points.length === 0) {
        return [];
    }

    const lats = points.map(point => point.lat);
    const lons = points.map(point => point.lon);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const minLon = Math.min(...lons);
    const maxLon = Math.max(...lons);
    const latSpan = Math.max(maxLat - minLat, 1e-6);
    const lonSpan = Math.max(maxLon - minLon, 1e-6);
    const innerWidth = Math.max(1, width - padding * 2);
    const innerHeight = Math.max(1, height - padding * 2);
    const scale = Math.min(innerWidth / lonSpan, innerHeight / latSpan);
    const offsetX = (width - lonSpan * scale) / 2;
    const offsetY = (height - latSpan * scale) / 2;

    return points.map(point => ({
        x: offsetX + (point.lon - minLon) * scale,
        y: height - offsetY - (point.lat - minLat) * scale,
    }));
}

function createJourneyRouteThumbnail(journey) {
    const rawRoutePoints = getJourneyCoordinatePoints(journey);
    const routePoints = getJourneyRoutePoints(journey);
    if (routePoints.length === 0 || rawRoutePoints.length === 0) return null;

    const width = 220;
    const height = 84;
    const isSinglePoint = routePoints.length === 1;
    const projected = projectJourneyRoutePoints(routePoints, {
        width,
        height,
        padding: isSinglePoint ? 20 : 10,
    });
    if (projected.length === 0) return null;

    const wrapper = document.createElement('div');
    wrapper.className = 'journey-route-thumb';

    const singlePointScatter = isSinglePoint ? buildSinglePointRouteScatter(rawRoutePoints, width, height) : null;
    const distanceLabel = isSinglePoint
        ? formatJourneyRouteDistance(singlePointScatter ? (singlePointScatter.radiusKm * 2) : 0)
        : formatJourneyRouteDistance(getJourneyRouteDistanceKm(routePoints));

    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('class', 'journey-route-thumb__svg');
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', '旅程路线缩略图');

    const defs = document.createElementNS(svgNS, 'defs');
    const gradient = document.createElementNS(svgNS, 'linearGradient');
    const gradientId = `journey-route-gradient-${Math.random().toString(36).slice(2, 10)}`;
    gradient.setAttribute('id', gradientId);
    gradient.setAttribute('x1', '0%');
    gradient.setAttribute('y1', '0%');
    gradient.setAttribute('x2', '100%');
    gradient.setAttribute('y2', '0%');

    const startStop = document.createElementNS(svgNS, 'stop');
    startStop.setAttribute('offset', '0%');
    startStop.setAttribute('stop-color', 'rgba(47, 143, 255, 0.35)');

    const endStop = document.createElementNS(svgNS, 'stop');
    endStop.setAttribute('offset', '100%');
    endStop.setAttribute('stop-color', 'rgba(47, 143, 255, 0.95)');

    gradient.appendChild(startStop);
    gradient.appendChild(endStop);
    defs.appendChild(gradient);
    svg.appendChild(defs);

    const pointsAttr = projected.map(point => `${point.x.toFixed(2)},${point.y.toFixed(2)}`).join(' ');

    if (projected.length > 1) {
        const glow = document.createElementNS(svgNS, 'polyline');
        glow.setAttribute('class', 'journey-route-thumb__glow');
        glow.setAttribute('points', pointsAttr);
        svg.appendChild(glow);

        const line = document.createElementNS(svgNS, 'polyline');
        line.setAttribute('class', 'journey-route-thumb__line');
        line.setAttribute('points', pointsAttr);
        line.setAttribute('stroke', `url(#${gradientId})`);
        svg.appendChild(line);
    } else {
        const rangeCircle = document.createElementNS(svgNS, 'circle');
        rangeCircle.setAttribute('class', 'journey-route-thumb__range');
        rangeCircle.setAttribute('cx', singlePointScatter.centerX.toFixed(2));
        rangeCircle.setAttribute('cy', singlePointScatter.centerY.toFixed(2));
        rangeCircle.setAttribute('r', singlePointScatter.radius.toFixed(2));
        svg.appendChild(rangeCircle);

        const crosshair = document.createElementNS(svgNS, 'path');
        crosshair.setAttribute('class', 'journey-route-thumb__crosshair');
        crosshair.setAttribute(
            'd',
            `M ${singlePointScatter.centerX.toFixed(2)} ${(singlePointScatter.centerY - 5).toFixed(2)} ` +
            `L ${singlePointScatter.centerX.toFixed(2)} ${(singlePointScatter.centerY + 5).toFixed(2)} ` +
            `M ${(singlePointScatter.centerX - 5).toFixed(2)} ${singlePointScatter.centerY.toFixed(2)} ` +
            `L ${(singlePointScatter.centerX + 5).toFixed(2)} ${singlePointScatter.centerY.toFixed(2)}`
        );
        svg.appendChild(crosshair);

        singlePointScatter.points.forEach(point => {
            const dot = document.createElementNS(svgNS, 'circle');
            dot.setAttribute('class', 'journey-route-thumb__scatter');
            dot.setAttribute('cx', point.x.toFixed(2));
            dot.setAttribute('cy', point.y.toFixed(2));
            dot.setAttribute('r', point.r.toFixed(2));
            dot.setAttribute('opacity', point.opacity.toFixed(2));
            svg.appendChild(dot);
        });
    }

    const startPoint = projected[0];
    const endPoint = projected[projected.length - 1];

    if (projected.length > 1) {
        const startDot = document.createElementNS(svgNS, 'circle');
        startDot.setAttribute('class', 'journey-route-thumb__dot journey-route-thumb__dot--start');
        startDot.setAttribute('cx', startPoint.x.toFixed(2));
        startDot.setAttribute('cy', startPoint.y.toFixed(2));
        startDot.setAttribute('r', '3.5');
        svg.appendChild(startDot);

        const endDot = document.createElementNS(svgNS, 'circle');
        endDot.setAttribute('class', 'journey-route-thumb__dot journey-route-thumb__dot--end');
        endDot.setAttribute('cx', endPoint.x.toFixed(2));
        endDot.setAttribute('cy', endPoint.y.toFixed(2));
        endDot.setAttribute('r', '4.5');
        svg.appendChild(endDot);
    }

    wrapper.appendChild(svg);

    if (distanceLabel) {
        const meta = document.createElement('div');
        meta.className = 'journey-route-thumb__meta';
        meta.textContent = distanceLabel;
        wrapper.appendChild(meta);
    }

    return wrapper;
}

async function persistJourneyConfig() {
    appConfig.journey = getJourneyConfigSnapshot();

    if (dataJsonSource.mode === 'local' && localDirHandle) {
        await waitForLocalProtectedWork();
        await LocalProcessorModule.saveConfigOnly(localDirHandle, photos, appConfig, dataJsonMeta);
        return;
    }

    if (dataJsonSource.mode === 'remote') {
        throw new Error('当前 data.json 来自静态服务器，浏览器无法直接回写服务器文件。');
    }

    throw new Error('当前没有可写入的 data.json。');
}

function setJourneySaveStatus(state, text) {
    setGlobalStatus(state, text);
}

function initJourneyView() {
    if (journeyInitialized) {
        if (typeof refreshJourneyView === 'function') {
            refreshJourneyView();
        }
        return;
    }
    journeyInitialized = true;

    const homeRadiusSlider = document.getElementById('home-radius-slider');
    const minDistSlider = document.getElementById('min-dist-slider');
    const minDurationSlider = document.getElementById('min-duration-slider');
    const minPhotosSlider = document.getElementById('min-photos-slider');
    const maxGapSlider = document.getElementById('max-gap-slider');
    const homeSelect = document.getElementById('home-select');
    const pickHomeOnMapBtn = document.getElementById('btn-pick-home-on-map');
    const homeSelectRow = homeSelect?.closest('.home-select-row') || null;

    const homeRadiusVal = document.getElementById('home-radius-val');
    const minDistVal = document.getElementById('min-dist-val');
    const minDurationVal = document.getElementById('min-duration-val');
    const minPhotosVal = document.getElementById('min-photos-val');
    const maxGapVal = document.getElementById('max-gap-val');

    applyJourneyConfigToControls();

    const refreshHomeCandidates = async (previousSelectedHome = null) => {
        homeCandidates = await enrichHomeCandidatesWithCity(
            detectHomeCandidates(photos, parseInt(homeRadiusSlider.value, 10))
        );
        homeCandidates = ensureManualHomeCandidate(homeCandidates, appConfig.journey.manualSelectedHome);
        populateHomeSelect(homeSelect, homeCandidates);

        const preferredHome = appConfig.journey.manualSelectedHome || previousSelectedHome || appConfig.journey.selectedHome;
        const matchedIndex = findMatchingHomeCandidate(homeCandidates, preferredHome);
        if (matchedIndex >= 0) {
            homeSelect.value = String(matchedIndex);
            selectedHome = homeCandidates[matchedIndex];
        } else {
            selectedHome = homeCandidates[0] || null;
        }
    };

    const scheduleJourneyPersist = () => {
        if (journeyPersistTimer) {
            clearTimeout(journeyPersistTimer);
        }

        if (journeyPersistStatusTimer) {
            clearTimeout(journeyPersistStatusTimer);
            journeyPersistStatusTimer = null;
        }

        setJourneySaveStatus('saving', '自动保存中');

        journeyPersistTimer = setTimeout(() => {
            journeyPersistTimer = null;
            let persistSucceeded = false;
            journeyPersistInFlight = persistJourneyConfig().then(() => {
                persistSucceeded = true;
                setJourneySaveStatus('saved', '已自动保存');
            }).catch((err) => {
                setJourneySaveStatus('error', '自动保存失败');
                console.error('自动保存旅程配置失败:', err);
            }).finally(() => {
                if (persistSucceeded) {
                    journeyPersistStatusTimer = setTimeout(() => {
                        setJourneySaveStatus('saved', '已自动保存');
                        journeyPersistStatusTimer = null;
                    }, 0);
                }
                journeyPersistInFlight = null;
            });
        }, 300);
    };

    const updateJourneys = () => {
        homeRadiusVal.textContent = homeRadiusSlider.value;
        minDistVal.textContent = minDistSlider.value;
        minDurationVal.textContent = minDurationSlider.value;
        minPhotosVal.textContent = minPhotosSlider.value;
        maxGapVal.textContent = maxGapSlider.value;

        const home = selectedHome;
        const params = {
            homeLat: home ? home.lat : null,
            homeLon: home ? home.lon : null,
            homeRadius: parseInt(homeRadiusSlider.value, 10),
            minDist: parseInt(minDistSlider.value, 10),
            minDuration: parseInt(minDurationSlider.value, 10),
            minPhotos: parseInt(minPhotosSlider.value, 10),
            maxGap: parseInt(maxGapSlider.value, 10),
        };

        const journeys = calculateJourneys(params);
        renderJourneys(journeys);
        journeyRenderedCount = isLocalMode
            ? photos.filter(p => p._processed && p.lat !== null).length
            : photos.filter(p => p.lat !== null).length;

        const mapGpsCount = photos.filter(p => p.lat !== null && p.lon !== null).length;
        if (mapRenderedCount >= mapGpsCount) {
            clearLocalDataDirty();
        }
    };

    const autoUpdateJourneys = () => {
        updateJourneys();
        scheduleJourneyPersist();
    };

    if (homeSelect && homeSelectRow) {
        let homeSelectPointerDown = false;

        const closeHomeSelect = () => {
            homeSelectRow.classList.remove('is-open');
        };

        const toggleHomeSelectOpenState = () => {
            homeSelectRow.classList.toggle('is-open');
        };

        homeSelect.addEventListener('focus', () => {
            if (!homeSelectPointerDown) {
                closeHomeSelect();
            }
        });

        homeSelect.addEventListener('blur', () => {
            homeSelectPointerDown = false;
            closeHomeSelect();
        });

        homeSelect.addEventListener('pointerdown', () => {
            homeSelectPointerDown = true;
            toggleHomeSelectOpenState();
        });

        homeSelect.addEventListener('keydown', () => {
            homeSelectRow.classList.add('is-open');
        });

        document.addEventListener('pointerdown', (event) => {
            if (!homeSelectRow.contains(event.target)) {
                closeHomeSelect();
            }
        });
    }

    refreshJourneyView = async () => {
        const previousSelectedHome = selectedHome ? { ...selectedHome } : appConfig.journey.selectedHome;
        await refreshHomeCandidates(previousSelectedHome);
        updateJourneys();
    };

    // 用户选择"家"
    homeSelect.addEventListener('change', () => {
        const idx = parseInt(homeSelect.value, 10);
        if (idx >= 0 && idx < homeCandidates.length) {
            selectedHome = homeCandidates[idx];
            appConfig.journey.manualSelectedHome = selectedHome;
        }
        autoUpdateJourneys();
    });

    pickHomeOnMapBtn.addEventListener('click', async () => {
        mapPickHomeState = { returnTab: 'view-journey' };
        if (typeof window.activateAppTab === 'function') {
            await window.activateAppTab('view-map');
        }
        showMapPickHomeBanner('点击地图选择家的位置，确认后将返回旅程页；取消则直接返回。', () => {
            cancelMapPickHome();
        });
    });

    // 家半径变动时重新检测候选地
    homeRadiusSlider.addEventListener('input', async () => {
        const previousSelectedHome = selectedHome ? { ...selectedHome } : appConfig.journey.selectedHome;
        await refreshHomeCandidates(previousSelectedHome);
        autoUpdateJourneys();
    });

    [minDistSlider, minDurationSlider, minPhotosSlider, maxGapSlider].forEach(slider => {
        slider.addEventListener('input', autoUpdateJourneys);
    });

    // 初始渲染
    refreshJourneyView();
}

/**
 * 填充"家"的下拉列表，异步加载城市名
 */
function populateHomeSelect(selectEl, candidates) {
    selectEl.innerHTML = '';
    if (candidates.length === 0) {
        const opt = document.createElement('option');
        opt.value = '';
        opt.disabled = true;
        opt.selected = true;
        opt.textContent = '未设置（缺少可用定位数据）';
        selectEl.appendChild(opt);
        selectedHome = null;
        return;
    }

    candidates.forEach((c, i) => {
        const opt = document.createElement('option');
        opt.value = i;
        const displayName = c.cityName || '未知地点';
        const coordInfo = c.coordinates.length > 1
            ? ` · ${c.coordinates.length} 组坐标`
            : '';
        opt.textContent = `${displayName} - ${c.count} 张照片${coordInfo}`;
        if (i === 0) opt.selected = true;
        selectEl.appendChild(opt);
    });

    // 默认选中第一个（照片最多的）
    selectedHome = candidates[0];
}

/**
 * 基于照片密度推断多个候选"家"位置
 * 返回按照片数降序排列的候选地点数组
 */
function detectHomeCandidates(photoList, radiusKm) {
    const gpsPhotos = photoList.filter(p => p.lat !== null && p.lon !== null);
    if (gpsPhotos.length === 0) return [];

    // 第1步：用 ~0.05 度网格（约 5km）统计照片密度
    const gridSize = 0.05;
    const grid = {};
    for (const p of gpsPhotos) {
        const key = `${Math.round(p.lat / gridSize)},${Math.round(p.lon / gridSize)}`;
        if (!grid[key]) grid[key] = [];
        grid[key].push(p);
    }

    // 第2步：将网格单元按照片数降序排列
    const cells = Object.entries(grid)
        .map(([key, arr]) => ({
            key,
            photos: arr,
            lat: arr.reduce((s, p) => s + p.lat, 0) / arr.length,
            lon: arr.reduce((s, p) => s + p.lon, 0) / arr.length,
            count: arr.length
        }))
        .sort((a, b) => b.count - a.count);

    // 第3步：贪心聚簇 — 从最密集的单元开始，合并 radiusKm 内的单元
    const used = new Set();
    const candidates = [];

    for (const cell of cells) {
        if (used.has(cell.key)) continue;

        // 收集该簇内所有照片
        let clusterPhotos = [];
        for (const other of cells) {
            if (used.has(other.key)) continue;
            if (getDistance(cell.lat, cell.lon, other.lat, other.lon) <= radiusKm) {
                clusterPhotos = clusterPhotos.concat(other.photos);
                used.add(other.key);
            }
        }

        if (clusterPhotos.length === 0) continue;

        const lat = clusterPhotos.reduce((s, p) => s + p.lat, 0) / clusterPhotos.length;
        const lon = clusterPhotos.reduce((s, p) => s + p.lon, 0) / clusterPhotos.length;

        candidates.push({ lat, lon, count: clusterPhotos.length, cityName: null });
    }

    // 第4步：先逐点查城市，再按城市合并
    return candidates;
}

// 核心算法：计算旅程
function calculateJourneys(params) {
    const { homeLat, homeLon, homeRadius, minDist, minDuration, minPhotos, maxGap } = params;
    if (photos.length === 0) return [];
    const effectiveHomeRadius = Math.max(homeRadius, selectedHome?.radiusKm || 0);

    const maxGapSec = maxGap * 3600;
    const minDurationSec = minDuration * 3600;

    // 按时间正序排列（旧→新）
    const sorted = [...photos].sort((a, b) => a.timestamp - b.timestamp);

    // 第1步：标记每张照片是否"在家"
    // 没有 GPS 的照片保持 null，不参与离家判定
    const awayPhotos = [];
    for (const p of sorted) {
        if (p.lat === null || p.lon === null) continue;
        if (homeLat === null || homeLon === null) {
            // 没有检测到家，所有有 GPS 的照片都算"在外"
            awayPhotos.push(p);
        } else {
            const distFromHome = getDistance(homeLat, homeLon, p.lat, p.lon);
            if (distFromHome > effectiveHomeRadius) {
                awayPhotos.push({ ...p, _distFromHome: distFromHome });
            }
        }
    }

    // 第2步：将连续的"在外"照片按时间间隔分割成旅程段
    if (awayPhotos.length === 0) return [];

    const rawJourneys = [];
    let currentTrip = [awayPhotos[0]];

    for (let i = 1; i < awayPhotos.length; i++) {
        const prev = awayPhotos[i - 1];
        const curr = awayPhotos[i];
        const gap = curr.timestamp - prev.timestamp;

        if (gap > maxGapSec) {
            rawJourneys.push(currentTrip);
            currentTrip = [curr];
        } else {
            currentTrip.push(curr);
        }
    }
    if (currentTrip.length > 0) {
        rawJourneys.push(currentTrip);
    }

    // 第3步：过滤 — 仅保留满足所有条件的旅程
    const validJourneys = rawJourneys.filter(trip => {
        // 3a. 照片数量 >= minPhotos
        if (trip.length < minPhotos) return false;

        // 3b. 时间跨度 >= minDuration
        const duration = trip[trip.length - 1].timestamp - trip[0].timestamp;
        if (duration < minDurationSec) return false;

        // 3c. 最远离家距离 >= minDist
        if (homeLat !== null && homeLon !== null) {
            const maxDistFromHome = Math.max(...trip.map(p => p._distFromHome || getDistance(homeLat, homeLon, p.lat, p.lon)));
            if (maxDistFromHome < minDist) return false;
        }

        return true;
    });

    return validJourneys;
}

const cityCache = {};
const REVERSE_GEOCODE_URL = 'https://nominatim.openstreetmap.org/reverse';

// 并发控制队列
const geocodeQueue = [];
let activeGeocodeRequests = 0;
const MAX_CONCURRENT_GEOCODE = 3;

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
            bestMatch = { name: item.name, distanceKm, coverageRatio, priority };
        }
    });

    return bestMatch?.name || '';
}

async function loadReverseGeocodeFallbackData() {
    try {
        const module = await import('./reverse-geocode.js');
        const data = module?.BUILTIN_REVERSE_GEOCODE;
        if (!Array.isArray(data)) return;
        reverseGeocodeFallbackData = data;
    } catch (error) {
        console.warn('加载内置逆地理 fallback 失败:', error);
    }
}

function getBuiltinReverseGeocodeFallback(lat, lon) {
    const safeLat = Number(lat);
    const safeLon = Number(lon);
    if (!Number.isFinite(safeLat) || !Number.isFinite(safeLon)) {
        return '';
    }

    const candidateProvinces = reverseGeocodeFallbackData.filter(item => isCoordinateInBounds(safeLat, safeLon, item));
    if (candidateProvinces.length === 0) return '';

    const cityCandidates = candidateProvinces.flatMap((item) => (
        Array.isArray(item.cities)
            ? item.cities.map(city => ({ ...city, provinceName: item.name || '' }))
            : []
    ));
    const city = matchRadiusFallback(safeLat, safeLon, cityCandidates);
    if (city) return city;

    return candidateProvinces[0]?.name || '';
}

function persistResolvedCityCache(key, city, lat, lon, cacheGroup) {
    cityCache[key] = city;
    if (!cacheGroup) return;

    const group = upsertCityGroup(appConfig.journey.cityGroups, {
        cityName: city,
        coordinates: [{ lat, lon, count: 0 }],
    });
    const ref = buildCityCacheRef(key, group.id, city);
    const existingIndex = appConfig.journey[cacheGroup].findIndex(item => item.key === key);
    if (existingIndex >= 0) {
        appConfig.journey[cacheGroup][existingIndex] = ref;
    } else {
        appConfig.journey[cacheGroup].push(ref);
    }
}

function resolvePhotoCityWithFallbackOnly(photo, options = {}) {
    if (!photo || photo.lat == null || photo.lon == null) {
        if (photo) photo.city = '';
        return '';
    }

    const key = normalizeCoordinateKey(photo.lat, photo.lon);
    const directCity = String(photo.city || '').trim();
    if (directCity && directCity !== '未知地点') {
        cityCache[key] = directCity;
        photo.city = directCity;
        return directCity;
    }

    const cachedCity = key ? cityCache[key] : '';
    if (cachedCity && cachedCity !== '未知地点') {
        photo.city = cachedCity;
        return cachedCity;
    }

    const cacheGroup = options.cacheGroup;
    const cityGroupIndex = indexCityGroups(appConfig.journey.cityGroups);
    if (cacheGroup) {
        const cachedEntry = findCityCacheRef(appConfig.journey[cacheGroup], key, cityGroupIndex);
        if (cachedEntry?.cityName && cachedEntry.cityName !== '未知地点') {
            cityCache[key] = cachedEntry.cityName;
            photo.city = cachedEntry.cityName;
            return cachedEntry.cityName;
        }
    }

    const builtinFallback = getBuiltinReverseGeocodeFallback(photo.lat, photo.lon);
    if (!builtinFallback) {
        photo.city = '';
        return '';
    }

    persistResolvedCityCache(key, builtinFallback, photo.lat, photo.lon, cacheGroup);
    photo.city = builtinFallback;
    return builtinFallback;
}

function fillMissingPhotoCitiesWithFallbackOnly(photoList, options = {}) {
    if (!Array.isArray(photoList) || photoList.length === 0) return false;
    let changed = false;
    photoList.forEach(photo => {
        const before = String(photo?.city || '').trim();
        const after = resolvePhotoCityWithFallbackOnly(photo, options);
        if ((before || '') !== (after || '')) {
            changed = true;
        }
    });
    return changed;
}

async function processGeocodeQueue() {
    if (activeGeocodeRequests >= MAX_CONCURRENT_GEOCODE || geocodeQueue.length === 0) {
        return;
    }

    activeGeocodeRequests++;
    const { lat, lon, resolve, reject } = geocodeQueue.shift();

    try {
        const safeLat = Number(lat);
        const safeLon = Number(lon);
        const isValidCoordinate = Number.isFinite(safeLat)
            && Number.isFinite(safeLon)
            && safeLat >= -90 && safeLat <= 90
            && safeLon >= -180 && safeLon <= 180;
        if (!isValidCoordinate) {
            resolve('未知地点');
            return;
        }

        const params = new URLSearchParams({
            format: 'jsonv2',
            lat: String(safeLat),
            lon: String(safeLon),
            'accept-language': 'zh-CN,zh'
        });
        const res = await fetch(`${REVERSE_GEOCODE_URL}?${params.toString()}`, {
            headers: {
                Accept: 'application/json'
            }
        });
        if (!res.ok) {
            resolve('未知地点');
            return;
        }
        const data = await res.json();
        const address = data?.address || {};
        let city = address.city
            || address.town
            || address.county
            || address.state
            || data?.name
            || '未知地点';
        city = city.replace(/市$/, '').replace(/省$/, '').replace(/自治区$/, '');
        resolve(city);
    } catch (err) {
        console.error('获取城市名称失败:', err);
        resolve('未知地点'); // 失败时也 resolve 默认值，避免卡住
    } finally {
        activeGeocodeRequests--;
        processGeocodeQueue(); // 处理下一个
    }
}

async function getCityName(lat, lon, options = {}) {
    if (lat === null || lon === null) return '未知地点';

    const key = normalizeCoordinateKey(lat, lon);
    if (cityCache[key]) return cityCache[key];

    const cacheGroup = options.cacheGroup;
    const cityGroupIndex = indexCityGroups(appConfig.journey.cityGroups);
    if (cacheGroup) {
        const cachedEntry = findCityCacheRef(appConfig.journey[cacheGroup], key, cityGroupIndex);
        if (cachedEntry) {
            cityCache[key] = cachedEntry.cityName || '未知地点';
            return cityCache[key];
        }
    }

    const builtinFallback = getBuiltinReverseGeocodeFallback(lat, lon);
    if (builtinFallback) {
        persistResolvedCityCache(key, builtinFallback, lat, lon, cacheGroup);
        return builtinFallback;
    }

    return new Promise((resolve, reject) => {
        geocodeQueue.push({
            lat,
            lon,
            resolve: (city) => {
                persistResolvedCityCache(key, city, lat, lon, cacheGroup);
                resolve(city);
            },
            reject
        });
        processGeocodeQueue();
    });
}

async function enrichHomeCandidatesWithCity(candidates) {
    const normalized = candidates.map(normalizeHomeCandidate);
    await Promise.all(normalized.map(async (candidate) => {
        const representative = candidate.coordinates[0] || candidate;
        const city = await getCityName(representative.lat, representative.lon, { cacheGroup: 'cityCache' });
        candidate.cityName = normalizeCityName(city);
    }));

    const mergedKnownCityCandidates = mergeCandidatesByCity(
        normalized.filter(candidate => shouldMergeCandidateByCity(candidate))
    );
    const unknownCityCandidates = normalized.filter(candidate => !shouldMergeCandidateByCity(candidate));

    return [...mergedKnownCityCandidates, ...unknownCityCandidates]
        .map(createCityGroup)
        .sort((a, b) => b.count - a.count);
}

let currentRenderId = 0;

function renderJourneyEmptyState(options = {}) {
    const list = document.getElementById('journey-list');
    if (!list) return;

    const title = options.title || '未检测到符合条件的旅程';
    const hint = options.hint || '试试调整<b>家的位置</b>，或调低<b>离家距离</b>、<b>时间跨度</b>和<b>最少照片数</b>阈值';

    list.innerHTML = `
        <div class="journey-empty">
            <div class="journey-empty-icon">🗺️</div>
            <div class="journey-empty-title">${title}</div>
            <div class="journey-empty-hint">${hint}</div>
        </div>`;
}

// 渲染旅程卡片
function renderJourneys(journeys) {
    currentRenderId++;
    const renderId = currentRenderId;

    const list = document.getElementById('journey-list');
    list.innerHTML = '';

    if (journeys.length === 0) {
        renderJourneyEmptyState();
        return;
    }

    const fragment = document.createDocumentFragment();

    // 倒序排列，最新的旅程在最上面
    journeys.slice().reverse().forEach((journey, index) => {
        const startTimestamp = journey[0].timestamp;
        const endTimestamp = journey[journey.length - 1].timestamp;

        const startDate = new Date(startTimestamp * 1000);
        const endDate = new Date(endTimestamp * 1000);

        const startTimeStr = startDate.toLocaleDateString();
        const endTimeStr = endDate.toLocaleDateString();
        const dateStr = startTimeStr === endTimeStr ? startTimeStr : `${startTimeStr} - ${endTimeStr}`;

        // 计算天数 (按自然日计算)
        const startDay = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate());
        const endDay = new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate());
        const days = Math.round((endDay - startDay) / (24 * 3600 * 1000)) + 1;

        const card = document.createElement('div');
        card.className = 'journey-card';

        // 头部
        const header = document.createElement('div');
        header.className = 'journey-header';

        const titleEl = document.createElement('div');
        titleEl.className = 'journey-title';
        titleEl.innerHTML = `<span class="loading-dots">正在生成标题</span>`; // 初始显示加载动画

        const metaEl = document.createElement('div');
        metaEl.className = 'journey-meta';
        metaEl.textContent = `${dateStr} · 共 ${journey.length} 张`;

        const titleWrap = document.createElement('div');
        titleWrap.className = 'journey-title-wrap';
        titleWrap.appendChild(titleEl);
        titleWrap.appendChild(metaEl);

        header.appendChild(titleWrap);
        card.appendChild(header);

        // 异步获取城市并更新标题
        const journeyLocation = buildJourneyLocationProfile(journey);

        // 设置超时，如果 5 秒后还没加载出来，就显示默认标题
        const defaultTitle = `旅程 #${journeys.length - index}`;
        let isTitleUpdated = false;

        const timeoutId = setTimeout(() => {
            if (currentRenderId === renderId && !isTitleUpdated) {
                titleEl.textContent = defaultTitle;
                isTitleUpdated = true;
            }
        }, 5000);

        if (journeyLocation) {
            const journeyTitleKey = createJourneyLocationCacheKey(journeyLocation, days);
            const cityGroupIndex = indexCityGroups(appConfig.journey.cityGroups);
            const cachedJourneyCity = journeyTitleKey
                ? findCityCacheRef(appConfig.journey.journeyCityCache, journeyTitleKey, cityGroupIndex)?.cityName
                : null;

            const applyTitle = (city) => {
                if (currentRenderId === renderId && !isTitleUpdated) {
                    titleEl.textContent = `${city}${days}日游`;
                    isTitleUpdated = true;
                    clearTimeout(timeoutId);
                }
            };

            if (cachedJourneyCity) {
                applyTitle(cachedJourneyCity);
            } else {
                getCityName(journeyLocation.lat, journeyLocation.lon, { cacheGroup: 'journeyCityCache' }).then(city => {
                    if (journeyTitleKey) {
                        const group = upsertCityGroup(appConfig.journey.cityGroups, {
                            cityName: city,
                            coordinates: [{ lat: journeyLocation.lat, lon: journeyLocation.lon, count: journeyLocation.photoCount || 0 }],
                        });
                        const ref = buildCityCacheRef(journeyTitleKey, group.id, city);
                        const existingIndex = appConfig.journey.journeyCityCache.findIndex(item => item.key === journeyTitleKey);
                        if (existingIndex >= 0) {
                            appConfig.journey.journeyCityCache[existingIndex] = ref;
                        } else {
                            appConfig.journey.journeyCityCache.push(ref);
                        }
                    }
                    applyTitle(city);
                }).catch(() => {
                    if (currentRenderId === renderId && !isTitleUpdated) {
                        titleEl.textContent = defaultTitle;
                        isTitleUpdated = true;
                        clearTimeout(timeoutId);
                    }
                });
            }
        } else {
            if (currentRenderId === renderId && !isTitleUpdated) {
                titleEl.textContent = `未知地点${days}日游`;
                isTitleUpdated = true;
                clearTimeout(timeoutId);
            }
        }

        // 预览图 (按屏幕宽度动态计算可显示数量，超出部分用渐变遮罩)
        const routeThumb = createJourneyRouteThumbnail(journey);
        const mediaRow = document.createElement('div');
        mediaRow.className = 'journey-media-row';

        const previewWrapper = document.createElement('div');
        previewWrapper.className = 'journey-preview-wrapper';

        // 每张缩略图100px + 10px间距，卡片内边距40px；有路线图时额外扣掉一段宽度
        const cardInnerWidth = document.getElementById('journey-list').clientWidth - 42 - (routeThumb ? 160 : 0);
        const maxVisible = Math.max(1, Math.floor((cardInnerWidth + 10) / 110));
        const hasMore = journey.length > maxVisible;
        const showCount = hasMore ? maxVisible : journey.length;
        const journeyGroupId = createPhotoCollectionGroupId('journey', journey);

        const preview = document.createElement('div');
        preview.className = 'journey-preview';
        journey.slice(0, showCount).forEach((photo, index) => {
            const a = createPhotoSwipeLink(photo, { groupId: journeyGroupId });

            const img = document.createElement('img');
            bindFallbackImage(img, photo);
            img.src = getPhotoThumbSrc(photo) || FALLBACK_IMAGE_URL;
            img.loading = 'lazy';

            a.appendChild(img);
            a.addEventListener('click', (event) => {
                event.preventDefault();
                openPhotoSwipeCollection(journey, index, { groupId: journeyGroupId });
            });
            preview.appendChild(a);
        });
        previewWrapper.appendChild(preview);

        if (hasMore) {
            const overlay = document.createElement('div');
            overlay.className = 'journey-expand-overlay';

            const expandBtn = document.createElement('button');
            expandBtn.className = 'journey-expand-btn';
            expandBtn.textContent = `展开 (${journey.length}张)`;
            expandBtn.addEventListener('click', () => {
                openJourneyModal(journey, titleEl.textContent);
            });

            overlay.appendChild(expandBtn);
            previewWrapper.appendChild(overlay);
        }

        if (routeThumb) {
            mediaRow.appendChild(routeThumb);
        }
        mediaRow.appendChild(previewWrapper);
        card.appendChild(mediaRow);

        fragment.appendChild(card);
    });

    list.appendChild(fragment);
}

// 旅程浮窗
function openJourneyModal(journey, title) {
    const journeyGroupId = createPhotoCollectionGroupId('journey', journey);
    // 创建浮窗
    const overlay = document.createElement('div');
    overlay.className = 'journey-modal-overlay';

    const modal = document.createElement('div');
    modal.className = 'journey-modal';

    // 头部
    const header = document.createElement('div');
    header.className = 'journey-modal-header';

    const titleEl = document.createElement('div');
    titleEl.className = 'journey-modal-title';
    titleEl.textContent = `${title} · 共 ${journey.length} 张`;

    const closeBtn = document.createElement('button');
    closeBtn.className = 'journey-modal-close';
    closeBtn.textContent = '✕';

    header.appendChild(titleEl);
    header.appendChild(closeBtn);
    modal.appendChild(header);

    // 照片网格
    const body = document.createElement('div');
    body.className = 'journey-modal-body';

    journey.forEach((photo, index) => {
        const a = createPhotoSwipeLink(photo, { groupId: journeyGroupId });

        const img = document.createElement('img');
        bindFallbackImage(img, photo);
        img.src = getPhotoThumbSrc(photo) || FALLBACK_IMAGE_URL;
        img.loading = 'lazy';

        a.appendChild(img);
        a.addEventListener('click', (event) => {
            event.preventDefault();
            openPhotoSwipeCollection(journey, index, { groupId: journeyGroupId });
        });
        body.appendChild(a);
    });

    modal.appendChild(body);
    overlay.appendChild(modal);
    document.body.appendChild(overlay);

    // 触发动画
    requestAnimationFrame(() => overlay.classList.add('active'));

    // 关闭逻辑
    let cleanupEscapeBinding = () => { };
    const close = () => {
        cleanupEscapeBinding();
        cleanupEscapeBinding = () => { };
        overlay.classList.remove('active');
        overlay.addEventListener('transitionend', () => overlay.remove(), { once: true });
    };

    cleanupEscapeBinding = bindModalEscapeToClose(overlay, close);

    closeBtn.addEventListener('click', close);
    overlay.addEventListener('click', (e) => {
        if (e.target === overlay) close();
    });
}

// 路径编码辅助：blob URL 和 data URL 不需要编码
function encodePhotoPath(rawPath) {
    if (!rawPath) return '';
    if (rawPath.startsWith('blob:') || rawPath.startsWith('data:')) return rawPath;
    const resolvedPath = dataJsonSource?.mode === 'remote'
        ? resolveRemoteAssetPath(rawPath)
        : rawPath;
    try {
        const url = new URL(resolvedPath, window.location.href);
        url.pathname = url.pathname.split('/').map(segment => encodeURIComponent(decodeURIComponent(segment))).join('/');
        return url.toString();
    } catch {
        return resolvedPath.split('/').map(encodeURIComponent).join('/');
    }
}

// 启动应用
document.addEventListener('DOMContentLoaded', init);