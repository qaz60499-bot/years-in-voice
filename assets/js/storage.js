export const DB_NAME = "years-in-voice-db";
export const DB_VERSION = 2;
export const APP_VERSION = "2.2.0";

const STORES = [
  "stories",
  "assets",
  "settings",
  "chapters",
  "responses",
  "people",
  "places",
  "shareRecords",
  "familyProfiles",
  "importedSources",
  "sharedStorySnapshots",
  "familyResponses",
  "familyAssets",
  "questionRequests",
  "playbackLists",
  "packageRecords",
  "tempFamilySessions"
];
let dbPromise;

export function uid(prefix = "id") {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
}

export function nowIso() {
  return new Date().toISOString();
}

export function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (!("indexedDB" in window)) {
      reject(new Error("当前浏览器不支持 IndexedDB，无法可靠保存照片和录音。"));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      for (const name of STORES) {
        if (!db.objectStoreNames.contains(name)) {
          const store = db.createObjectStore(name, { keyPath: "id" });
          if (name === "assets" || name === "responses") store.createIndex("storyId", "storyId", { unique: false });
          if (name === "sharedStorySnapshots") {
            store.createIndex("storyId", "storyId", { unique: false });
            store.createIndex("sourceId", "sourceId", { unique: false });
            store.createIndex("updatedAt", "updatedAt", { unique: false });
          }
          if (name === "familyResponses") {
            store.createIndex("storyId", "storyId", { unique: false });
            store.createIndex("status", "status", { unique: false });
            store.createIndex("updatedAt", "updatedAt", { unique: false });
          }
          if (name === "familyAssets") {
            store.createIndex("storyId", "storyId", { unique: false });
            store.createIndex("responseId", "responseId", { unique: false });
          }
          if (name === "questionRequests") store.createIndex("storyId", "storyId", { unique: false });
          if (name === "packageRecords") {
            store.createIndex("packageId", "packageId", { unique: false });
            store.createIndex("packageType", "packageType", { unique: false });
          }
          if (name === "stories") {
            store.createIndex("status", "status", { unique: false });
            store.createIndex("updatedAt", "updatedAt", { unique: false });
          }
        }
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("打开本地数据库失败。"));
  });
  return dbPromise;
}

function tx(storeName, mode = "readonly") {
  return openDb().then((db) => db.transaction(storeName, mode).objectStore(storeName));
}

export async function getAll(storeName) {
  const store = await tx(storeName);
  return new Promise((resolve, reject) => {
    const req = store.getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

export async function getOne(storeName, id) {
  const store = await tx(storeName);
  return new Promise((resolve, reject) => {
    const req = store.get(id);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

export async function putOne(storeName, value) {
  const store = await tx(storeName, "readwrite");
  return new Promise((resolve, reject) => {
    const req = store.put(value);
    req.onsuccess = () => resolve(value);
    req.onerror = () => reject(req.error);
  });
}

export async function deleteOne(storeName, id) {
  const store = await tx(storeName, "readwrite");
  return new Promise((resolve, reject) => {
    const req = store.delete(id);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

export async function clearStore(storeName) {
  const store = await tx(storeName, "readwrite");
  return new Promise((resolve, reject) => {
    const req = store.clear();
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

export async function getByIndex(storeName, indexName, value) {
  const db = await openDb();
  const store = db.transaction(storeName).objectStore(storeName).index(indexName);
  return new Promise((resolve, reject) => {
    const req = store.getAll(value);
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

export async function saveSettings(settings) {
  localStorage.setItem("ylv_settings", JSON.stringify(settings));
  return putOne("settings", { id: "main", ...settings, updatedAt: nowIso() });
}

export async function loadSettings() {
  const fallback = {
    fontScale: "large",
    contrast: "normal",
    reduceMotion: false,
    readAloud: true,
    soundFeedback: false,
    showTips: true,
    onboarded: false,
    userMode: "self"
  };
  try {
    const local = JSON.parse(localStorage.getItem("ylv_settings") || "null");
    if (local) return { ...fallback, ...local };
  } catch {}
  const saved = await getOne("settings", "main").catch(() => null);
  return { ...fallback, ...(saved || {}) };
}

export async function seedChapters() {
  const current = await getAll("chapters");
  if (current.length) return current.sort((a, b) => a.order - b.order);
  const names = ["童年", "家乡", "求学", "工作", "爱情与家庭", "朋友", "兴趣", "重要选择", "生活智慧", "想留给家人的话"];
  const chapters = names.map((name, order) => ({
    id: uid("chapter"),
    name,
    order,
    description: "",
    hidden: false,
    createdAt: nowIso(),
    updatedAt: nowIso()
  }));
  await Promise.all(chapters.map((chapter) => putOne("chapters", chapter)));
  return chapters;
}

export async function storyAssets(storyId) {
  return getByIndex("assets", "storyId", storyId);
}

export async function storyResponses(storyId) {
  return getByIndex("responses", "storyId", storyId);
}

export async function deleteStoryCascade(storyId) {
  const [assets, responses] = await Promise.all([storyAssets(storyId), storyResponses(storyId)]);
  await Promise.all([
    ...assets.map((asset) => deleteOne("assets", asset.id)),
    ...responses.map((response) => deleteOne("responses", response.id)),
    deleteOne("stories", storyId)
  ]);
}

export async function blobToDataUrl(blob) {
  if (!blob) return "";
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export function dataUrlToBlob(dataUrl) {
  if (!dataUrl) return null;
  const [meta, payload] = dataUrl.split(",");
  const mime = /data:(.*?);base64/.exec(meta)?.[1] || "application/octet-stream";
  const binary = atob(payload);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

export async function buildJsonBackup() {
  const [stories, assets, settings, chapters, responses, people, places, shareRecords] = await Promise.all([
    getAll("stories"),
    getAll("assets"),
    loadSettings(),
    getAll("chapters"),
    getAll("responses"),
    getAll("people"),
    getAll("places"),
    getAll("shareRecords")
  ]);
  const encodedAssets = [];
  for (const asset of assets) {
    encodedAssets.push({
      ...asset,
      blob: await blobToDataUrl(asset.blob),
      originalBlob: await blobToDataUrl(asset.originalBlob),
      previewBlob: await blobToDataUrl(asset.previewBlob)
    });
  }
  const backup = {
    schemaVersion: "1.0.0",
    appVersion: APP_VERSION,
    exportedAt: nowIso(),
    stories,
    settings,
    chapters,
    responses,
    people,
    places,
    shareRecords,
    assets: encodedAssets,
    assetsManifest: encodedAssets.map((asset) => ({
      id: asset.id,
      storyId: asset.storyId,
      type: asset.kind,
      fileName: asset.fileName,
      mimeType: asset.mimeType,
      size: asset.size || 0
    }))
  };
  backup.checksum = simpleChecksum(JSON.stringify({ ...backup, checksum: "" }));
  return backup;
}

export async function importJsonBackup(backup, { merge = true } = {}) {
  if (!backup || !backup.schemaVersion || !Array.isArray(backup.stories)) {
    throw new Error("这不是有效的岁月留声备份文件。");
  }
  const collections = ["stories", "chapters", "responses", "people", "places", "shareRecords"];
  const report = { added: 0, updated: 0, skipped: 0, conflicts: 0 };
  if (!merge) {
    await Promise.all(["stories", "assets", "chapters", "responses", "people", "places", "shareRecords"].map(clearStore));
  } else {
    const [existingStories, existingAssets, existingResponses] = await Promise.all([
      getAll("stories"),
      getAll("assets"),
      getAll("responses")
    ]);
    if (!existingStories.length && !existingAssets.length && !existingResponses.length && backup.chapters?.length) {
      await clearStore("chapters");
    }
  }
  for (const name of collections) {
    for (const item of backup[name] || []) {
      const exists = await getOne(name, item.id);
      if (exists && merge) {
        report.conflicts += 1;
        const newer = new Date(item.updatedAt || item.createdAt || 0) > new Date(exists.updatedAt || exists.createdAt || 0);
        if (!newer) {
          report.skipped += 1;
          continue;
        }
        report.updated += 1;
      } else {
        report.added += 1;
      }
      await putOne(name, item);
    }
  }
  for (const asset of backup.assets || []) {
    const restored = {
      ...asset,
      blob: dataUrlToBlob(asset.blob),
      originalBlob: dataUrlToBlob(asset.originalBlob),
      previewBlob: dataUrlToBlob(asset.previewBlob)
    };
    await putOne("assets", restored);
  }
  if (backup.settings) await saveSettings(backup.settings);
  return report;
}

export async function estimateStorage() {
  const assets = await getAll("assets").catch(() => []);
  const stories = await getAll("stories").catch(() => []);
  const totals = { photos: 0, audio: 0, other: JSON.stringify(stories).length };
  for (const asset of assets) {
    const size = asset.size || asset.blob?.size || asset.originalBlob?.size || 0;
    if (asset.kind === "photo") totals.photos += size;
    else if (asset.kind === "audio" || asset.kind === "response-audio") totals.audio += size;
    else totals.other += size;
  }
  if (navigator.storage?.estimate) {
    const estimate = await navigator.storage.estimate();
    totals.quota = estimate.quota || 0;
    totals.usage = estimate.usage || totals.photos + totals.audio + totals.other;
  }
  return totals;
}

export function formatBytes(bytes = 0) {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 10 || unit === 0 ? 0 : 1)} ${units[unit]}`;
}

function simpleChecksum(text) {
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) {
    hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}
