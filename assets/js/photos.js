export function isImageFile(file) {
  return !!file && /^image\/(jpeg|png|webp|gif|heic|heif|bmp)$/i.test(file.type || "");
}

export function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export async function makeImagePreview(file, { maxSize = 1400, quality = 0.82 } = {}) {
  const url = await fileToDataUrl(file);
  const image = await loadImage(url);
  const scale = Math.min(1, maxSize / Math.max(image.width, image.height));
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { alpha: false });
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(image, 0, 0, width, height);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
  return {
    previewBlob: blob,
    width: image.width,
    height: image.height,
    previewWidth: width,
    previewHeight: height
  };
}

export function loadImage(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("照片无法读取，请换一张或改用文字保存。"));
    image.src = src;
  });
}

export function objectUrl(blob) {
  return blob ? URL.createObjectURL(blob) : "";
}

export async function renderStoryImage({ story, photoBlob, responses = [] }) {
  const canvas = document.createElement("canvas");
  canvas.width = 1200;
  canvas.height = 1600;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fffdf8";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#526f61";
  ctx.fillRect(0, 0, canvas.width, 18);
  ctx.fillStyle = "#1f2a24";
  ctx.font = "700 58px Microsoft YaHei, sans-serif";
  wrapText(ctx, story.title || "未命名故事", 80, 112, 1040, 70, 2);
  ctx.font = "32px Microsoft YaHei, sans-serif";
  ctx.fillStyle = "#5d675f";
  ctx.fillText(story.timeInfo || "时间不确定", 80, 250);
  let y = 300;
  if (photoBlob) {
    try {
      const img = await loadImage(URL.createObjectURL(photoBlob));
      const ratio = Math.min(1040 / img.width, 560 / img.height);
      const w = img.width * ratio;
      const h = img.height * ratio;
      ctx.fillStyle = "#efe7da";
      ctx.fillRect(80, y, 1040, 560);
      ctx.drawImage(img, 80 + (1040 - w) / 2, y + (560 - h) / 2, w, h);
      y += 620;
    } catch {
      y += 20;
    }
  }
  ctx.font = "36px Microsoft YaHei, sans-serif";
  ctx.fillStyle = "#1f2a24";
  y = wrapText(ctx, story.text || story.originalText || "这段故事还没有文字摘要。", 80, y, 1040, 58, 11);
  if (responses.length) {
    ctx.fillStyle = "#526f61";
    ctx.font = "700 34px Microsoft YaHei, sans-serif";
    ctx.fillText("家人回应", 80, y + 48);
    ctx.font = "30px Microsoft YaHei, sans-serif";
    ctx.fillStyle = "#1f2a24";
    wrapText(ctx, `${responses[0].authorName || "家人"}：${responses[0].text || "留下了一段语音回应。"}`, 80, y + 98, 1040, 48, 3);
  }
  ctx.font = "26px Microsoft YaHei, sans-serif";
  ctx.fillStyle = "#5d675f";
  ctx.fillText("岁月留声 · 原声与照片保存在本设备或备份中", 80, 1530);
  return new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
}

function wrapText(ctx, text, x, y, maxWidth, lineHeight, maxLines = 99) {
  const words = Array.from(String(text || ""));
  let line = "";
  let lines = 0;
  for (const char of words) {
    const test = line + char;
    if (ctx.measureText(test).width > maxWidth && line) {
      ctx.fillText(line, x, y);
      y += lineHeight;
      lines += 1;
      line = char;
      if (lines >= maxLines) return y;
    } else {
      line = test;
    }
  }
  if (line && lines < maxLines) {
    ctx.fillText(line, x, y);
    y += lineHeight;
  }
  return y;
}
