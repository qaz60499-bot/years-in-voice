import { blobToDataUrl, buildJsonBackup, formatBytes, getAll, storyAssets, storyResponses } from "./storage.js";
import { renderStoryImage } from "./photos.js";

export function downloadBlob(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export async function downloadJsonBackup() {
  const backup = await buildJsonBackup();
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json;charset=utf-8" });
  downloadBlob(blob, `岁月留声_完整备份_${dateStamp()}.json`);
  return backup;
}

export async function downloadStoryImage(story) {
  const [assets, responses] = await Promise.all([storyAssets(story.id), storyResponses(story.id)]);
  const photo = assets.find((asset) => asset.kind === "photo");
  const blob = await renderStoryImage({ story, photoBlob: photo?.previewBlob || photo?.originalBlob, responses });
  downloadBlob(blob, `${safeName(story.title || "故事卡")}.png`);
}

export async function downloadStorySharePackage(story, { ownerDisplayName = "长辈" } = {}) {
  const assets = await storyAssets(story.id);
  const encodedAssets = [];
  for (const asset of assets) {
    const blob = asset.blob || asset.originalBlob || asset.previewBlob;
    if (!blob) continue;
    encodedAssets.push({
      id: asset.id,
      storyId: asset.storyId,
      kind: asset.kind,
      fileName: asset.fileName || "",
      caption: asset.caption || "",
      mimeType: asset.mimeType || blob.type || "",
      size: asset.size || blob.size || 0,
      duration: asset.duration || 0,
      blob: await blobToDataUrl(blob),
      previewBlob: await blobToDataUrl(asset.previewBlob),
      originalBlob: await blobToDataUrl(asset.originalBlob)
    });
  }
  const now = new Date().toISOString();
  const pack = {
    packageType: "story-share",
    schemaVersion: "family-share-1.0.0",
    appVersion: "2.2.0",
    packageId: `story_share_${story.id}_${Date.now().toString(36)}`,
    exportedAt: now,
    ownerDisplayName,
    revision: story.updatedAt || now,
    permissions: {
      canView: true,
      canPlayAudio: true,
      canAddTextResponse: true,
      canAddVoiceResponse: true,
      canAddPhoto: true,
      canAddPerspective: true,
      canDownloadMedia: false,
      canReExportStory: false
    },
    stories: [{
      storyId: story.id,
      title: story.title || "未命名故事",
      text: story.text || story.originalText || "",
      originalText: story.originalText || "",
      theme: story.theme || "",
      people: story.people || "",
      place: story.place || "",
      timeInfo: story.timeInfo || "",
      createdAt: story.createdAt || now,
      updatedAt: story.updatedAt || now,
      snapshotRevision: story.updatedAt || now,
      permissions: null,
      mediaRefs: encodedAssets.map((asset) => asset.id)
    }],
    assets: encodedAssets,
    readme: "这是岁月留声本地故事包。家人导入后只能在当前设备回应，不能远程同步。"
  };
  const blob = new Blob([JSON.stringify(pack, null, 2)], { type: "application/json;charset=utf-8" });
  downloadBlob(blob, `岁月留声_给家人的故事包_${safeName(story.title || "故事")}_${dateStamp()}.json`);
  return pack;
}

export async function downloadMediaZip() {
  const [stories, assets, responses, chapters] = await Promise.all([
    getAll("stories"),
    getAll("assets"),
    getAll("responses"),
    getAll("chapters")
  ]);
  const files = [];
  const manifest = {
    schemaVersion: "1.0.0",
    exportedAt: new Date().toISOString(),
    note: "媒体文件来自本设备本地 IndexedDB。manifest.json 记录文件与故事的对应关系。",
    stories,
    chapters,
    responses,
    assets: []
  };
  for (const asset of assets) {
    const blob = asset.originalBlob || asset.blob || asset.previewBlob;
    if (!blob) continue;
    const ext = extFromMime(asset.mimeType || blob.type || "application/octet-stream");
    const fileName = `${asset.kind || "asset"}_${asset.storyId || "none"}_${asset.id}.${ext}`;
    files.push({ name: `media/${fileName}`, data: new Uint8Array(await blob.arrayBuffer()) });
    manifest.assets.push({
      id: asset.id,
      storyId: asset.storyId,
      kind: asset.kind,
      fileName: `media/${fileName}`,
      originalName: asset.fileName || "",
      mimeType: blob.type || asset.mimeType || "",
      size: blob.size || asset.size || 0
    });
  }
  files.push({ name: "manifest.json", data: encodeText(JSON.stringify(manifest, null, 2)) });
  files.push({ name: "README.txt", data: encodeText("岁月留声媒体备份。照片和录音为原始用户资产；请和 JSON 完整备份一起保存。") });
  const zipBlob = makeZip(files);
  downloadBlob(zipBlob, `岁月留声_媒体备份_${dateStamp()}.zip`);
  return { count: files.length - 2, size: formatBytes(zipBlob.size) };
}

export async function buildPrintHtml({ stories, assetsByStory, responsesByStory, chapters }) {
  const photoData = new Map();
  for (const [storyId, assets] of assetsByStory.entries()) {
    const photo = assets.find((asset) => asset.kind === "photo");
    if (photo?.previewBlob || photo?.originalBlob) {
      photoData.set(storyId, await blobToDataUrl(photo.previewBlob || photo.originalBlob));
    }
  }
  const chapterName = (id) => chapters.find((chapter) => chapter.id === id)?.name || "";
  const cards = stories.map((story) => {
    const image = photoData.get(story.id);
    const responses = responsesByStory.get(story.id) || [];
    return `
      <article class="print-story">
        <h2>${escapeHtml(story.title || "未命名故事")}</h2>
        <p><strong>时间：</strong>${escapeHtml(story.timeInfo || "不确定")}</p>
        <p><strong>章节：</strong>${escapeHtml((story.chapterIds || []).map(chapterName).filter(Boolean).join("、") || "未归类")}</p>
        ${image ? `<img src="${image}" alt="">` : ""}
        <p>${escapeHtml(story.text || story.originalText || "这段故事保留了原声，文字以后再补。").replace(/\n/g, "<br>")}</p>
        <p><strong>人物：</strong>${escapeHtml(story.people || "未标记")}　<strong>地点：</strong>${escapeHtml(story.place || "未标记")}</p>
        ${responses.length ? `<h3>家人回应</h3>${responses.map((item) => `<p>${escapeHtml(item.authorName || "家人")}：${escapeHtml(item.text || "留下了一段语音回应。")}</p>`).join("")}` : ""}
      </article>`;
  }).join("");
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>岁月留声打印版</title><style>
    body{font-family:"Microsoft YaHei",sans-serif;line-height:1.7;color:#111;margin:32px;}
    h1{font-size:32px} h2{font-size:24px;margin-bottom:4px}.print-story{break-inside:avoid;border-top:2px solid #999;padding:20px 0}.print-story img{max-width:100%;max-height:420px;display:block;margin:12px 0}
  </style></head><body><h1>岁月留声回忆打印版</h1><p>导出时间：${new Date().toLocaleString("zh-CN")}</p>${cards || "<p>还没有可打印的故事。</p>"}</body></html>`;
}

function encodeText(text) {
  return new TextEncoder().encode(text);
}

function makeZip(files) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const file of files) {
    const name = encodeText(file.name);
    const data = file.data instanceof Uint8Array ? file.data : new Uint8Array(file.data);
    const crc = crc32(data);
    const local = concat([
      u32(0x04034b50), u16(20), u16(0), u16(0), u16(0), u16(0),
      u32(crc), u32(data.length), u32(data.length), u16(name.length), u16(0), name, data
    ]);
    localParts.push(local);
    const central = concat([
      u32(0x02014b50), u16(20), u16(20), u16(0), u16(0), u16(0), u16(0),
      u32(crc), u32(data.length), u32(data.length), u16(name.length), u16(0), u16(0),
      u16(0), u16(0), u32(0), u32(offset), name
    ]);
    centralParts.push(central);
    offset += local.length;
  }
  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const end = concat([
    u32(0x06054b50), u16(0), u16(0), u16(files.length), u16(files.length),
    u32(centralSize), u32(offset), u16(0)
  ]);
  return new Blob([...localParts, ...centralParts, end], { type: "application/zip" });
}

function u16(value) {
  const b = new Uint8Array(2);
  new DataView(b.buffer).setUint16(0, value, true);
  return b;
}

function u32(value) {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, value >>> 0, true);
  return b;
}

function concat(parts) {
  const length = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

let crcTable;
function crc32(data) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let i = 0; i < 256; i += 1) {
      let c = i;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[i] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i += 1) crc = crcTable[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function extFromMime(mime) {
  if (mime.includes("jpeg")) return "jpg";
  if (mime.includes("png")) return "png";
  if (mime.includes("webp")) return "webp";
  if (mime.includes("mp4")) return "m4a";
  if (mime.includes("ogg")) return "ogg";
  if (mime.includes("webm")) return "webm";
  return "bin";
}

function dateStamp() {
  return new Date().toISOString().slice(0, 10).replaceAll("-", "");
}

function safeName(name) {
  return String(name).replace(/[\\/:*?"<>|]/g, "_").slice(0, 40) || "故事卡";
}

function escapeHtml(value) {
  return String(value || "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;"
  })[char]);
}
