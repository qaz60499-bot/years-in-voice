import { QUESTIONS, THEMES } from "../data/questions.js";
import { RecorderSession, formatDuration, supportsRecording } from "./audio.js";
import { downloadBlob, downloadJsonBackup, downloadMediaZip, downloadStoryImage, downloadStorySharePackage, buildPrintHtml } from "./export.js";
import { isImageFile, makeImagePreview, objectUrl } from "./photos.js";
import {
  clearStore,
  blobToDataUrl,
  dataUrlToBlob,
  deleteOne,
  deleteStoryCascade,
  estimateStorage,
  formatBytes,
  getAll,
  getOne,
  importJsonBackup,
  loadSettings,
  nowIso,
  openDb,
  putOne,
  saveSettings,
  seedChapters,
  storyAssets,
  storyResponses,
  uid
} from "./storage.js";
import {
  activeDraft,
  addResponse,
  changeQuestion,
  chapterCounts,
  createDraft,
  currentQuestion,
  drafts,
  moveToReview,
  publishStory,
  publishedStories,
  saveStoryPatch,
  sensitivePrompt,
  storyMatchesFilter,
  suggestTitles
} from "./stories.js";

const app = document.querySelector("#app");
const toastNode = document.querySelector("#toast");
const dialogRoot = document.querySelector("#dialog-root");

const state = {
  route: "today",
  id: "",
  settings: {},
  stories: [],
  chapters: [],
  assets: [],
  responses: [],
  assetUrls: new Map(),
  filter: {},
  recorder: null,
  responseRecorder: null,
  playbackIndex: 0,
  subtitles: true,
  editingStory: "",
  family: {
    profile: null,
    sources: [],
    stories: [],
    responses: [],
    assets: [],
    questions: [],
    playlists: [],
    packages: [],
    sessions: [],
    filter: {},
    recordingStoryId: ""
  }
};

const FAMILY_PROFILE_KEY = "ylv_family_profile_id";
const FAMILY_PERMISSIONS = {
  canView: true,
  canPlayAudio: true,
  canAddTextResponse: true,
  canAddVoiceResponse: true,
  canAddPhoto: true,
  canAddPerspective: true,
  canDownloadMedia: false,
  canReExportStory: false
};

init().catch((error) => {
  app.innerHTML = errorView(error.message || "应用启动失败。");
});

async function init() {
  await openDb();
  state.settings = await loadSettings();
  applySettings();
  state.chapters = await seedChapters();
  await refreshData();
  window.addEventListener("hashchange", renderFromHash);
  window.addEventListener("keydown", (event) => {
    if (event.key === "Tab") document.body.classList.add("keyboard-nav");
  });
  window.addEventListener("pointerdown", () => document.body.classList.remove("keyboard-nav"));
  window.addEventListener("beforeunload", revokeAssetUrls);
  document.body.addEventListener("click", onClick);
  document.body.addEventListener("input", onInput);
  document.body.addEventListener("change", onChange);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      state.recorder?.pause();
      state.responseRecorder?.pause();
    }
  });
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }
  renderFromHash();
}

async function refreshData() {
  [state.stories, state.chapters, state.assets, state.responses] = await Promise.all([
    getAll("stories"),
    getAll("chapters"),
    getAll("assets"),
    getAll("responses")
  ]);
  state.stories.sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
  state.chapters.sort((a, b) => a.order - b.order);
}

async function refreshFamilyData() {
  const [profiles, sources, stories, responses, assets, questions, playlists, packages, sessions] = await Promise.all([
    getAll("familyProfiles"),
    getAll("importedSources"),
    getAll("sharedStorySnapshots"),
    getAll("familyResponses"),
    getAll("familyAssets"),
    getAll("questionRequests"),
    getAll("playbackLists"),
    getAll("packageRecords"),
    getAll("tempFamilySessions")
  ]);
  const profileId = localStorage.getItem(FAMILY_PROFILE_KEY);
  state.family.profile = profiles.find((item) => item.id === profileId) || profiles[0] || null;
  state.family.sources = sources.sort((a, b) => new Date(b.importedAt || 0) - new Date(a.importedAt || 0));
  state.family.stories = stories.sort((a, b) => new Date(b.updatedAt || b.importedAt || 0) - new Date(a.updatedAt || a.importedAt || 0));
  state.family.responses = responses.sort((a, b) => new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0));
  state.family.assets = assets;
  state.family.questions = questions.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  state.family.playlists = playlists;
  state.family.packages = packages.sort((a, b) => new Date(b.createdAt || b.importedAt || 0) - new Date(a.createdAt || a.importedAt || 0));
  state.family.sessions = sessions;
}

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, "");
  if (raw.startsWith("family/")) return { route: "familyApp", id: raw.slice("family/".length) || "welcome" };
  const [route = "", id = ""] = raw.split("/");
  return { route: route || (state.settings.onboarded ? "today" : "welcome"), id };
}

async function renderFromHash() {
  const parsed = parseHash();
  state.route = parsed.route;
  state.id = decodeURIComponent(parsed.id || "");
  await refreshData();
  if (state.route === "familyApp") await refreshFamilyData();
  await render();
}

function navigate(route, id = "") {
  const next = `#${route}${id ? `/${encodeURIComponent(id)}` : ""}`;
  if (location.hash === next) renderFromHash();
  else location.hash = next;
}

function familyPath() {
  return state.id || "welcome";
}

function navigateFamily(path = "home") {
  const next = `#/family/${path}`;
  if (location.hash === next) renderFromHash();
  else location.hash = next;
}

async function render() {
  revokeAssetUrls();
  updateNav();
  const route = state.route;
  if (!state.settings.onboarded && route !== "welcome" && route !== "familyApp") {
    app.innerHTML = renderWelcome();
    focusPageTitle();
    return;
  }
  if (route === "welcome") app.innerHTML = renderWelcome();
  else if (route === "familyApp") await renderFamilyApp();
  else if (route === "today") await renderToday();
  else if (route === "compose") await renderCompose();
  else if (route === "review") await renderReview();
  else if (route === "library") await renderLibrary();
  else if (route === "story") await renderStoryDetailV21();
  else if (route === "chapters") await renderChapters();
  else if (route === "family") await renderFamily();
  else if (route === "playback") await renderPlayback();
  else if (route === "export") await renderExport();
  else if (route === "settings") await renderSettings();
  else app.innerHTML = errorView("没有找到这个页面。");
  focusPageTitle();
}

function updateNav() {
  const inFamilyApp = state.route === "familyApp";
  configureMainNav(inFamilyApp ? "family" : "elder");
  const familyFirst = inFamilyApp ? familyPath().split("/")[0] : "";
  const hidden = (!state.settings.onboarded && !inFamilyApp) || state.route === "welcome" || (inFamilyApp && ["welcome", "profile", "import", "session"].includes(familyFirst));
  document.body.classList.toggle("hide-main-nav", hidden);
  document.body.classList.toggle("family-mode", inFamilyApp);
  const group = navGroup(state.route);
  document.querySelectorAll(".nav-item").forEach((button) => {
    const active = inFamilyApp ? button.dataset.familyPath === group : button.dataset.route === group;
    button.classList.toggle("is-active", active);
    if (active) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
}

function navGroup(route) {
  if (route === "familyApp") {
    const first = familyPath().split("/")[0];
    if (["stories", "story", "respond"].includes(first)) return "stories";
    if (["together", "playlist", "question"].includes(first)) return "together";
    if (["settings", "export", "records"].includes(first)) return "settings";
    return "home";
  }
  if (["library", "chapters", "story", "playback", "review"].includes(route)) return "library";
  if (["settings", "export", "help"].includes(route)) return "settings";
  if (["compose"].includes(route)) return "today";
  return route;
}

function configureMainNav(mode) {
  const elder = [
    { route: "today", label: "今天", icon: "#i-home" },
    { route: "library", label: "回忆", icon: "#i-book" },
    { route: "family", label: "家庭", icon: "#i-family" },
    { route: "settings", label: "我的", icon: "#i-settings" }
  ];
  const family = [
    { route: "familyApp", familyPath: "home", href: "#/family/home", label: "首页", icon: "#i-home" },
    { route: "familyApp", familyPath: "stories", href: "#/family/stories", label: "故事", icon: "#i-book" },
    { route: "familyApp", familyPath: "together", href: "#/family/together", label: "一起回忆", icon: "#i-family" },
    { route: "familyApp", familyPath: "settings", href: "#/family/settings", label: "我的", icon: "#i-settings" }
  ];
  const items = mode === "family" ? family : elder;
  document.querySelectorAll(".nav-item").forEach((button, index) => {
    const item = items[index];
    if (!item) return;
    button.dataset.route = item.route;
    button.dataset.familyPath = item.familyPath || "";
    button.dataset.href = item.href || "";
    const label = button.querySelector("span");
    const use = button.querySelector("use");
    if (label) label.textContent = item.label;
    if (use) use.setAttribute("href", item.icon);
  });
}

function focusPageTitle() {
  const title = app.querySelector("[data-page-title], .view-title, h2, h1");
  if (!title) return;
  title.setAttribute("tabindex", "-1");
  title.focus({ preventScroll: true });
}

function revokeAssetUrls() {
  for (const url of state.assetUrls.values()) {
    if (url?.startsWith("blob:")) URL.revokeObjectURL(url);
  }
  state.assetUrls.clear();
}

function renderWelcome() {
  return `
    <section class="stack-lg" aria-labelledby="welcome-title">
      <div class="hero-question">
        <p class="eyebrow">欢迎</p>
        <h2 id="welcome-title" data-page-title>把照片、声音和故事留在这台设备里</h2>
        <p>不需要注册，想说多少都可以，随时能修改和带走。内容默认不会自动发送到其他手机。</p>
      </div>
      <form class="panel stack" data-form="welcome">
        <fieldset class="stack">
          <legend class="section-title">谁在使用？</legend>
          <label><input type="radio" name="userMode" value="self" checked> 我自己使用</label>
          <label><input type="radio" name="userMode" value="assisted"> 家人陪我开始</label>
        </fieldset>
        <details>
          <summary class="section-title">显示和声音设置</summary>
          <div class="stack">
            <label>字号选择
              <select name="fontScale">
                <option value="normal">标准字号</option>
                <option value="large" selected>大字号</option>
                <option value="xlarge">特大字号</option>
              </select>
            </label>
            <label><input type="checkbox" name="readAloud" checked> 显示朗读按钮</label>
            <label><input type="checkbox" name="soundFeedback"> 保存时播放轻提示音</label>
          </div>
        </details>
        <button class="primary" type="button" data-action="finish-welcome">
          <svg><use href="#i-check"></use></svg><span>开始讲第一条故事</span>
        </button>
      </form>
    </section>`;
}

async function renderToday() {
  const q = currentQuestion();
  const active = await activeDraft();
  const recent = (await publishedStories()).slice(0, 2);
  const prompt = sensitivePrompt(q);
  app.innerHTML = `
    <section class="stack-lg" aria-labelledby="today-title">
      <div class="hero-question">
        <p class="eyebrow">${greeting()} · 今日一个问题</p>
        <h2 id="today-title">${escapeHtml(q.text)}</h2>
        ${prompt ? `<p class="notice warning">${escapeHtml(prompt)}</p>` : ""}
        <div class="hero-actions">
          <button class="primary" type="button" data-action="start-draft" data-mode="audio">
            <svg><use href="#i-mic"></use></svg><span>按一下，开始讲</span>
          </button>
          <button class="secondary" type="button" data-action="start-draft" data-mode="text">
            <svg><use href="#i-book"></use></svg><span>写几句话</span>
          </button>
          <button class="secondary" type="button" data-action="start-draft" data-mode="photo">
            <svg><use href="#i-image"></use></svg><span>加一张照片</span>
          </button>
        </div>
        <div class="inline-actions">
          <button class="ghost" type="button" data-action="later-question">以后再说</button>
          <button class="ghost" type="button" data-action="change-question">换一个问题</button>
          ${state.settings.readAloud ? `<button class="ghost" type="button" data-action="read-question">朗读问题</button>` : ""}
        </div>
      </div>
      ${active ? `
        <section class="panel stack" aria-labelledby="draft-title">
          <h2 class="section-title" id="draft-title">继续上次讲述</h2>
          <p>${escapeHtml(active.title || active.questionText || "上次的故事草稿")} · ${statusText(active.status)}</p>
          <button type="button" data-route="${active.status === "review" ? "review" : "compose"}" data-id="${active.id}">继续编辑</button>
        </section>` : ""}
      <section class="stack" aria-labelledby="recent-title">
        <div class="action-row">
          <h2 class="section-title" id="recent-title">最近成果</h2>
          <button class="ghost" type="button" data-route="library">查看全部</button>
        </div>
        ${recent.length ? `<div class="grid">${recent.map(renderStoryCard).join("")}</div>` : emptyState("这里还没有故事。今天只留下一句话，也算一个开始。")}
      </section>
    </section>`;
}

async function renderCompose() {
  let story = state.id ? await getOne("stories", state.id) : await activeDraft();
  if (!story) {
    story = await createDraft({ questionId: currentQuestion().id });
    state.id = story.id;
  }
  const assets = await storyAssets(story.id);
  const audioAssets = assets.filter((asset) => asset.kind === "audio").sort(byCreated);
  const photoAssets = assets.filter((asset) => asset.kind === "photo").sort(byCreated);
  const photo = photoAssets.at(-1);
  const audio = audioAssets.at(-1);
  const chapters = state.chapters.filter((chapter) => !chapter.hidden);
  app.innerHTML = `
    <section class="stack-lg" aria-labelledby="compose-title">
      <div>
        <p class="eyebrow">草稿会自动保存</p>
        <h2 class="view-title" id="compose-title">${escapeHtml(story.questionText || "今天想说什么？")}</h2>
        ${sensitivePrompt(story) ? `<p class="notice warning">${escapeHtml(sensitivePrompt(story))}</p>` : ""}
      </div>
      <div class="two-col">
        <form class="panel stack" data-story-id="${story.id}">
          <label>先留下一句话或原话
            <textarea data-field="originalText" placeholder="想起多少就写多少，也可以只写一个线索。">${escapeHtml(story.originalText || "")}</textarea>
          </label>
          <div class="record-box">
            <div>
              <span class="record-state" id="record-state">未开始录音</span>
              <div class="record-time" id="record-time">00:00</div>
            </div>
            ${supportsRecording() ? `
              <div class="hero-actions">
                <button type="button" data-action="record-start" data-story-id="${story.id}">
                  <svg><use href="#i-mic"></use></svg><span>开始录音</span>
                </button>
                <button class="secondary" type="button" data-action="record-pause">暂停</button>
                <button class="secondary" type="button" data-action="record-resume">继续</button>
                <button class="ghost" type="button" data-action="record-stop" data-story-id="${story.id}">保存录音</button>
              </div>` : `<p class="notice warning">当前浏览器不支持直接录音。可以先写几句话，或在支持录音的浏览器打开。</p>`}
            ${audio ? renderAudio(assetUrl(audio), audio.duration) + `<button class="danger" type="button" data-action="delete-asset" data-asset-id="${audio.id}">删除这段录音</button>` : `<p class="muted">录音保存后，原声会作为独立资产保留。</p>`}
          </div>
          <div class="record-box">
            <label>选择一张照片
              <input type="file" accept="image/*" data-photo-input data-story-id="${story.id}">
            </label>
            <div class="photo-preview" id="photo-preview">
              ${photo ? `<img src="${assetUrl(photo, "preview")}" alt="已选择的故事照片" style="transform: rotate(${photo.rotation || 0}deg)">` : `<p class="muted">没有照片也没关系，声音本身就是一份珍贵记录。</p>`}
            </div>
            ${photo ? `<div class="inline-actions"><button class="ghost" type="button" data-action="rotate-photo" data-asset-id="${photo.id}">旋转照片</button><button class="danger" type="button" data-action="delete-asset" data-asset-id="${photo.id}">删除照片</button></div>` : ""}
          </div>
          <div class="form-grid">
            <label>故事时间
              <input data-field="timeInfo" placeholder="例如：大约 1978 年、年轻时、不确定" value="${escapeAttr(story.timeInfo || "")}">
            </label>
            <label>人物
              <input data-field="people" placeholder="例如：母亲、老同事、不想标记也可以" value="${escapeAttr(story.people || "")}">
            </label>
            <label>地点
              <input data-field="place" placeholder="例如：老家门口、单位宿舍" value="${escapeAttr(story.place || "")}">
            </label>
          </div>
          <label>归入章节
            <select data-field="chapterIds" multiple size="5">
              ${chapters.map((chapter) => `<option value="${chapter.id}" ${(story.chapterIds || []).includes(chapter.id) ? "selected" : ""}>${escapeHtml(chapter.name)}</option>`).join("")}
            </select>
          </label>
          <div class="hero-actions">
            <button class="primary" type="button" data-action="to-review" data-story-id="${story.id}">
              <svg><use href="#i-save"></use></svg><span>整理并确认</span>
            </button>
            <button class="ghost" type="button" data-route="today">以后再继续</button>
          </div>
        </form>
        <aside class="panel stack">
          <h3 class="section-title">不会丢的地方</h3>
          <p>文字、照片和录音都会保存到本设备的浏览器存储里。换设备前请到“备份”导出。</p>
          <p class="muted">系统不会自动把内容分享给家人，也不会把整理稿当成您的原话。</p>
        </aside>
      </div>
    </section>`;
}

async function renderReview() {
  const story = await getOne("stories", state.id);
  if (!story) return app.innerHTML = errorView("没有找到要确认的故事。");
  const assets = await storyAssets(story.id);
  const audio = assets.filter((asset) => asset.kind === "audio").sort(byCreated).at(-1);
  const photo = assets.filter((asset) => asset.kind === "photo").sort(byCreated).at(-1);
  const titles = suggestTitles(story);
  app.innerHTML = `
    <section class="stack-lg" aria-labelledby="review-title">
      <div>
        <p class="eyebrow">整理建议 · 需要本人确认</p>
        <h2 class="view-title" id="review-title">看看意思有没有改变</h2>
      </div>
      <form class="two-col" data-story-id="${story.id}">
        <div class="panel stack">
          ${photo ? `<div class="photo-preview"><img src="${assetUrl(photo, "preview")}" alt="故事照片"></div>` : ""}
          ${audio ? renderAudio(assetUrl(audio), audio.duration) : `<p class="notice warning">还没有原声。也可以只保存文字故事。</p>`}
          <label>标题
            <input data-field="title" value="${escapeAttr(story.title || "")}">
          </label>
          <div class="inline-actions">${titles.map((title) => `<button class="ghost" type="button" data-action="use-title" data-title="${escapeAttr(title)}">${escapeHtml(title)}</button>`).join("")}</div>
          <label>整理稿
            <textarea data-field="reviewText">${escapeHtml(story.reviewText || "")}</textarea>
          </label>
          <label>原话对照
            <textarea data-field="originalText">${escapeHtml(story.originalText || "")}</textarea>
          </label>
          <label><input type="checkbox" data-field="hiddenFromPlayback" ${story.hiddenFromPlayback ? "checked" : ""}> 只保存，不出现在播放和导出默认列表中</label>
          <div class="hero-actions">
            <button class="primary" type="button" data-action="publish-story" data-story-id="${story.id}">
              <svg><use href="#i-check"></use></svg><span>确认保存到回忆库</span>
            </button>
            <button class="ghost" type="button" data-route="compose" data-id="${story.id}">回去修改</button>
          </div>
        </div>
        <aside class="panel stack">
          <h3 class="section-title">真实性边界</h3>
          <p>这里没有接入云端 AI。整理稿只做轻量排版和默认标题建议，您可以完全改掉或只保留原声。</p>
          <p>原声和原话不会被覆盖；家人补充也不会替换您的正文。</p>
        </aside>
      </form>
    </section>`;
}

async function renderLibrary() {
  const stories = state.stories.filter((story) => story.status === "published").filter((story) => storyMatchesFilter(story, state.filter));
  app.innerHTML = `
    <section class="stack-lg" aria-labelledby="library-title">
      <div class="action-row">
        <div>
          <p class="eyebrow">照片、原声、文字和章节</p>
          <h2 class="view-title" id="library-title">回忆库</h2>
        </div>
        <button class="secondary" type="button" data-route="chapters">人生章节</button>
      </div>
      <form class="panel form-grid" data-form="filters">
        <label>搜索故事
          <input data-filter="query" value="${escapeAttr(state.filter.query || "")}" placeholder="标题、人物、地点、正文">
        </label>
        <label>章节
          <select data-filter="chapterId">
            <option value="">全部章节</option>
            ${state.chapters.map((chapter) => `<option value="${chapter.id}" ${state.filter.chapterId === chapter.id ? "selected" : ""}>${escapeHtml(chapter.name)}</option>`).join("")}
          </select>
        </label>
        <label>主题
          <select data-filter="theme">
            <option value="">全部主题</option>
            ${THEMES.map((theme) => `<option value="${theme}" ${state.filter.theme === theme ? "selected" : ""}>${escapeHtml(theme)}</option>`).join("")}
          </select>
        </label>
        <label><input type="checkbox" data-filter="withPhoto" ${state.filter.withPhoto ? "checked" : ""}> 只看有照片的故事</label>
      </form>
      ${stories.length ? `<div class="grid">${stories.map(renderStoryCard).join("")}</div>` : emptyState("没有符合条件的故事。可以换个筛选，或从今天的问题开始。")}
    </section>`;
}

async function renderStoryDetail() {
  const story = await getOne("stories", state.id);
  if (!story) return app.innerHTML = errorView("没有找到这条故事。");
  const [assets, responses] = await Promise.all([storyAssets(story.id), storyResponses(story.id)]);
  const audio = assets.filter((asset) => asset.kind === "audio").sort(byCreated).at(-1);
  const photos = assets.filter((asset) => asset.kind === "photo");
  const responseAudio = new Map(assets.filter((asset) => asset.kind === "response-audio").map((asset) => [asset.id, asset]));
  app.innerHTML = `
    <section class="stack-lg" aria-labelledby="story-title">
      <form class="two-col" data-story-id="${story.id}">
        <article class="panel stack">
          <p class="eyebrow">${escapeHtml(story.theme || "故事")} · ${escapeHtml(story.timeInfo || "时间不确定")}</p>
          <label>标题
            <input class="view-title" data-field="title" id="story-title" value="${escapeAttr(story.title || "")}">
          </label>
          ${photos.length ? `<div class="grid">${photos.map((photo) => `<figure class="story-cover"><img src="${assetUrl(photo, "preview")}" alt="${escapeAttr(photo.caption || "故事照片")}"></figure>`).join("")}</div>` : ""}
          ${audio ? renderAudio(assetUrl(audio), audio.duration) : `<p class="notice warning">这条故事没有原声，仍可保存文字和照片。</p>`}
          <label>故事正文
            <textarea data-field="text">${escapeHtml(story.text || "")}</textarea>
          </label>
          <details>
            <summary>查看原话和修改历史</summary>
            <p>${escapeHtml(story.originalText || "没有单独记录原话。")}</p>
            ${(story.history || []).map((item) => `<p class="muted">${new Date(item.at).toLocaleString("zh-CN")}：${escapeHtml(item.text)}</p>`).join("")}
          </details>
          <div class="form-grid">
            <label>人物<input data-field="people" value="${escapeAttr(story.people || "")}"></label>
            <label>地点<input data-field="place" value="${escapeAttr(story.place || "")}"></label>
            <label>时间<input data-field="timeInfo" value="${escapeAttr(story.timeInfo || "")}"></label>
          </div>
          <div class="hero-actions">
            <button type="button" data-action="download-story-image" data-story-id="${story.id}">导出故事图片</button>
            <button class="secondary" type="button" data-action="share-story" data-story-id="${story.id}">分享这条故事</button>
            <button class="danger" type="button" data-action="delete-story" data-story-id="${story.id}">
              <svg><use href="#i-trash"></use></svg><span>删除故事</span>
            </button>
          </div>
        </article>
        <aside class="panel stack">
          <h3 class="section-title">家庭回应</h3>
          <ul class="response-list">${responses.length ? responses.map((response) => renderResponse(response, responseAudio.get(response.audioId))).join("") : `<li>还没有回应。可以让家人先听/看这一条，再留一句话。</li>`}</ul>
          <label>回应人
            <input data-response-field="authorName" value="家人">
          </label>
          <label>关系
            <input data-response-field="relation" placeholder="例如：女儿、孙子、老同事">
          </label>
          <label>留一句话或不同视角
            <textarea data-response-field="text" placeholder="先回应具体故事，再补充您记得的版本。"></textarea>
          </label>
          <label><input type="checkbox" data-response-field="perspective"> 这是一个不同视角，不覆盖原文</label>
          <div class="inline-actions">
            <button type="button" data-action="add-response" data-story-id="${story.id}">保存文字回应</button>
            <button class="secondary" type="button" data-action="response-record-start" data-story-id="${story.id}">录语音回应</button>
            <button class="ghost" type="button" data-action="response-record-stop" data-story-id="${story.id}">保存语音回应</button>
          </div>
        </aside>
      </form>
    </section>`;
}

async function renderStoryDetailV21() {
  const story = await getOne("stories", state.id);
  if (!story) return app.innerHTML = errorView("没有找到这条故事。");
  const [assets, responses] = await Promise.all([storyAssets(story.id), storyResponses(story.id)]);
  const audio = assets.filter((asset) => asset.kind === "audio").sort(byCreated).at(-1);
  const photos = assets.filter((asset) => asset.kind === "photo");
  const responseAudio = new Map(assets.filter((asset) => asset.kind === "response-audio").map((asset) => [asset.id, asset]));
  const editing = state.editingStory === story.id;
  app.innerHTML = `
    <section class="stack-lg story-detail" aria-labelledby="story-title">
      <div class="action-row">
        <div>
          <p class="eyebrow">${escapeHtml(story.theme || "故事")} · ${escapeHtml(story.timeInfo || "时间不确定")}</p>
          <h2 class="view-title" id="story-title" data-page-title>${escapeHtml(story.title || "未命名故事")}</h2>
        </div>
        <button class="secondary" type="button" data-route="playback">一起播放</button>
      </div>
      <div class="two-col">
        <article class="panel stack" data-story-id="${story.id}">
          ${photos.length ? `<div class="story-photo-strip">${photos.map((photo) => `<figure class="story-cover"><img src="${assetUrl(photo, "preview")}" alt="${escapeAttr(photo.caption || "故事照片")}"></figure>`).join("")}</div>` : `<div class="story-cover"><svg width="76" height="76" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-book"></use></svg></div>`}
          <ul class="meta-list">
            ${story.people ? `<li class="badge">人物：${escapeHtml(story.people)}</li>` : ""}
            ${story.place ? `<li class="badge">地点：${escapeHtml(story.place)}</li>` : ""}
            ${audio ? `<li class="badge">有原声</li>` : ""}
          </ul>
          ${audio ? renderAudio(assetUrl(audio), audio.duration) : `<p class="notice warning">这条故事没有原声，仍可保存文字和照片。</p>`}
          ${editing ? `
            <label>标题<input data-field="title" value="${escapeAttr(story.title || "")}"></label>
            <label>故事正文<textarea data-field="text">${escapeHtml(story.text || "")}</textarea></label>
            <div class="form-grid">
              <label>人物<input data-field="people" value="${escapeAttr(story.people || "")}"></label>
              <label>地点<input data-field="place" value="${escapeAttr(story.place || "")}"></label>
              <label>时间<input data-field="timeInfo" value="${escapeAttr(story.timeInfo || "")}"></label>
            </div>
            <button type="button" data-action="finish-edit-story">完成编辑</button>
          ` : `
            <div class="story-body">${escapeHtml(story.text || story.originalText || "这段故事保留了原声，文字以后再慢慢补。").replace(/\n/g, "<br>")}</div>
            <button class="secondary" type="button" data-action="edit-story" data-story-id="${story.id}">编辑这条故事</button>
          `}
          <details>
            <summary>查看原话和修改历史</summary>
            <p>${escapeHtml(story.originalText || "没有单独记录原话。")}</p>
            ${(story.history || []).map((item) => `<p class="muted">${new Date(item.at).toLocaleString("zh-CN")}：${escapeHtml(item.text)}</p>`).join("")}
          </details>
          <div class="hero-actions">
            <button type="button" data-action="download-story-image" data-story-id="${story.id}">保存单条故事图片</button>
            <button class="secondary" type="button" data-action="share-story" data-story-id="${story.id}">准备分享文字</button>
            <button class="secondary" type="button" data-action="export-story-package" data-story-id="${story.id}">生成给家人的故事包</button>
            <button class="ghost" type="button" data-action="start-family-session" data-story-id="${story.id}">请家人同机回应</button>
          </div>
          <div class="soft-panel stack danger-note">
            <h3 class="section-title">危险操作</h3>
            <p>删除后这段内容将从本设备移除。建议重要内容先保存全部回忆。</p>
            <button class="danger" type="button" data-action="delete-story" data-story-id="${story.id}">
              <svg><use href="#i-trash"></use></svg><span>删除故事</span>
            </button>
          </div>
        </article>
        <aside class="panel stack">
          <h3 class="section-title">家庭回应</h3>
          <p class="muted">当前版本是同一台设备上的家庭回应，不会自动发送到其他手机。</p>
          <ul class="response-list">${responses.length ? responses.map((response) => renderResponse(response, responseAudio.get(response.audioId))).join("") : `<li>还没有回应。可以把设备交给家人，让他们先听/看这一条，再留一句话。</li>`}</ul>
          <label>回应人<input data-response-field="authorName" value="家人"></label>
          <label>关系<input data-response-field="relation" placeholder="例如：女儿、孙子、老同事"></label>
          <label>留一句话或不同视角<textarea data-response-field="text" placeholder="先回应具体故事，再补充您记得的版本。"></textarea></label>
          <label><input type="checkbox" data-response-field="perspective"> 这是一个不同视角，不覆盖原文</label>
          <div class="inline-actions">
            <button type="button" data-action="add-response" data-story-id="${story.id}">保存文字回应</button>
            <button class="secondary" type="button" data-action="response-record-start" data-story-id="${story.id}">录语音回应</button>
            <button class="ghost" type="button" data-action="response-record-stop" data-story-id="${story.id}">保存语音回应</button>
          </div>
        </aside>
      </div>
    </section>`;
}

async function renderChapters() {
  const published = await publishedStories();
  const counts = chapterCounts(published, state.chapters);
  app.innerHTML = `
    <section class="stack-lg" aria-labelledby="chapters-title">
      <div class="action-row">
        <div><p class="eyebrow">可重命名、隐藏、自建</p><h2 class="view-title" id="chapters-title">人生章节</h2></div>
        <button type="button" data-action="add-chapter">新增章节</button>
      </div>
      <div class="grid">${counts.map((chapter) => `
        <article class="panel stack">
          <label>章节名称<input data-chapter-field="name" data-chapter-id="${chapter.id}" value="${escapeAttr(chapter.name)}"></label>
          <p>${chapter.count} 条故事</p>
          <label><input type="checkbox" data-chapter-field="hidden" data-chapter-id="${chapter.id}" ${chapter.hidden ? "checked" : ""}> 暂时隐藏这个章节</label>
        </article>`).join("")}</div>
    </section>`;
}

async function renderFamily() {
  const stories = await publishedStories();
  const responses = state.responses.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  app.innerHTML = `
    <section class="stack-lg" aria-labelledby="family-title">
      <div>
        <p class="eyebrow">本地版家庭共创</p>
        <h2 class="view-title" id="family-title">家庭回应与权限</h2>
      </div>
      <div class="panel stack">
        <h3 class="section-title">真实说明</h3>
        <p>当前没有后端，不能实时远程共享。您可以导出单条故事、完整备份或打印版给家人；家人回应需要在这台设备上回填，或通过导入备份合并。</p>
        <button type="button" data-action="make-local-invite">生成本地邀请说明</button>
        <p id="invite-output" class="soft-panel hidden"></p>
      </div>
      <div class="two-col">
        <section class="panel stack">
          <h3 class="section-title">待回应故事</h3>
          ${stories.length ? stories.slice(0, 6).map((story) => `<button class="ghost" type="button" data-route="story" data-id="${story.id}">${escapeHtml(story.title || "未命名故事")}</button>`).join("") : emptyState("还没有可回应的故事。")}
        </section>
        <section class="panel stack">
          <h3 class="section-title">最近回应</h3>
          <ul class="response-list">${responses.length ? responses.slice(0, 8).map((response) => `<li><strong>${escapeHtml(response.authorName || "家人")}</strong>：${escapeHtml(response.text || "留下了一段语音回应。")}</li>`).join("") : "<li>还没有回应。</li>"}</ul>
        </section>
      </div>
    </section>`;
}

async function renderFamilyApp() {
  await refreshFamilyData();
  const [view = "welcome", id = ""] = familyPath().split("/");
  if (view === "welcome") app.innerHTML = renderFamilyWelcome();
  else if (view === "profile") app.innerHTML = renderFamilyProfile();
  else if (view === "import") app.innerHTML = renderFamilyImport();
  else if (view === "home") app.innerHTML = renderFamilyHome();
  else if (view === "stories") app.innerHTML = renderFamilyStories();
  else if (view === "story") app.innerHTML = renderFamilyStory(id);
  else if (view === "respond") app.innerHTML = renderFamilyRespond(id);
  else if (view === "together") app.innerHTML = renderFamilyTogether();
  else if (view === "export") app.innerHTML = renderFamilyExport();
  else if (view === "records") app.innerHTML = renderFamilyRecords();
  else if (view === "settings") app.innerHTML = renderFamilySettings();
  else if (view === "session") app.innerHTML = renderFamilySession(id);
  else app.innerHTML = errorView("没有找到这个家人端页面。");
}

function renderFamilyWelcome() {
  return `
    <section class="stack-lg family-view" aria-labelledby="family-welcome-title">
      <div class="hero-question family-hero">
        <p class="eyebrow">家人端 · 本地文件交换</p>
        <h2 id="family-welcome-title" data-page-title>和家人一起补上回忆里的声音、照片和另一种视角</h2>
        <p>家人端不会连接云端，也不会自动通知长辈。导入故事包、写回应、导出回应包，都只发生在当前设备。</p>
      </div>
      <div class="grid">
        <article class="panel stack">
          <h3 class="section-title">我是家人</h3>
          <p>导入长辈给出的故事包，听故事、写回应、录语音、加照片，再导出回应包交还。</p>
          <button type="button" data-action="family-start">开始家人端</button>
        </article>
        <article class="panel stack">
          <h3 class="section-title">我是长辈</h3>
          <p>回到长辈端继续记录。要给家人回应，请先进入某条已保存故事，生成给家人的故事包。</p>
          <button class="secondary" type="button" data-route="today">回到长辈端</button>
        </article>
      </div>
    </section>`;
}

function renderFamilyProfile() {
  const profile = state.family.profile || {};
  return `
    <section class="stack-lg family-view" aria-labelledby="family-profile-title">
      <div><p class="eyebrow">F01 家人资料</p><h2 class="view-title" id="family-profile-title" data-page-title>先写一下你是谁</h2></div>
      <form class="panel stack" data-form="family-profile">
        <label>你的名字
          <input data-family-profile="displayName" autocomplete="name" value="${escapeAttr(profile.displayName || "")}" placeholder="例如：小林">
        </label>
        <label>和长辈的关系
          <input data-family-profile="relation" value="${escapeAttr(profile.relation || "")}" placeholder="例如：女儿、孙子、老同事">
        </label>
        <label>代表颜色
          <select data-family-profile="color">
            ${["松绿", "湖蓝", "暖橙", "紫藤"].map((item) => `<option value="${item}" ${profile.color === item ? "selected" : ""}>${item}</option>`).join("")}
          </select>
        </label>
        <div class="inline-actions">
          <button type="button" data-action="family-save-profile">保存并继续</button>
          <button class="secondary" type="button" data-action="family-go-import">去导入故事包</button>
        </div>
      </form>
    </section>`;
}

function renderFamilyImport() {
  return `
    <section class="stack-lg family-view" aria-labelledby="family-import-title">
      <div><p class="eyebrow">F02 故事包导入</p><h2 class="view-title" id="family-import-title" data-page-title>导入长辈给你的故事包</h2></div>
      <div class="panel stack">
        <p>请选择长辈端导出的“给家人的故事包 JSON”，或长辈端完整 JSON 备份。导入后只保存在本设备，不会上传。</p>
        <label class="file-drop">选择故事包文件
          <input type="file" accept="application/json,.json" data-family-import>
        </label>
        <p class="muted">如果收到 ZIP，请先让长辈端导出 JSON 故事包。本离线版不会伪装解析未支持的云端或压缩包流程。</p>
      </div>
      ${state.family.packages.length ? `<section class="panel stack"><h3 class="section-title">最近导入记录</h3>${renderPackageList("import")}</section>` : ""}
    </section>`;
}

function renderFamilyHome() {
  const profile = state.family.profile;
  const recent = state.family.stories.slice(0, 4);
  const drafts = state.family.responses.filter((item) => item.status !== "exported");
  return `
    <section class="stack-lg family-view" aria-labelledby="family-home-title">
      <div class="action-row">
        <div><p class="eyebrow">家人端首页</p><h2 class="view-title" id="family-home-title" data-page-title>${escapeHtml(profile?.displayName || "家人")}，今天从一个小回应开始</h2></div>
        <button type="button" data-action="family-go-import">导入故事包</button>
      </div>
      <div class="grid stats-grid">
        <article class="panel stack"><strong>${state.family.stories.length}</strong><span>已导入故事</span></article>
        <article class="panel stack"><strong>${state.family.responses.length}</strong><span>本地回应</span></article>
        <article class="panel stack"><strong>${state.family.questions.length}</strong><span>想听的问题</span></article>
      </div>
      <section class="panel stack">
        <div class="action-row"><h3 class="section-title">最近的故事</h3><button class="secondary" type="button" data-action="family-view-stories">查看全部</button></div>
        ${recent.length ? `<div class="grid">${recent.map(renderFamilyStoryCard).join("")}</div>` : emptyState("还没有导入故事包。")}
      </section>
      <section class="panel stack">
        <div class="action-row"><h3 class="section-title">待交还回应</h3><button type="button" data-action="family-export-responses">生成回应包</button></div>
        ${drafts.length ? `<ul class="response-list">${drafts.slice(0, 6).map(renderFamilyResponseItem).join("")}</ul>` : `<p class="muted">保存回应后，会在这里等待导出给长辈。</p>`}
      </section>
    </section>`;
}

function renderFamilyStories() {
  const query = (state.family.filter.query || "").trim().toLowerCase();
  const status = state.family.filter.status || "";
  let stories = state.family.stories;
  if (query) stories = stories.filter((story) => `${story.title} ${story.text} ${story.people} ${story.place}`.toLowerCase().includes(query));
  if (status === "responded") stories = stories.filter((story) => state.family.responses.some((item) => item.storyId === story.storyId));
  if (status === "favorite") stories = stories.filter((story) => story.favorite);
  if (status === "listened") stories = stories.filter((story) => story.listenedAt);
  return `
    <section class="stack-lg family-view" aria-labelledby="family-stories-title">
      <div><p class="eyebrow">F04 共享故事库</p><h2 class="view-title" id="family-stories-title" data-page-title>长辈分享给你的故事</h2></div>
      <div class="panel form-grid">
        <label>搜索故事<input data-family-filter="query" value="${escapeAttr(state.family.filter.query || "")}" placeholder="标题、人物、地点"></label>
        <label>筛选
          <select data-family-filter="status">
            <option value="">全部</option>
            <option value="responded" ${status === "responded" ? "selected" : ""}>我回应过</option>
            <option value="listened" ${status === "listened" ? "selected" : ""}>我听过</option>
            <option value="favorite" ${status === "favorite" ? "selected" : ""}>已收藏</option>
          </select>
        </label>
      </div>
      ${stories.length ? `<div class="grid">${stories.map(renderFamilyStoryCard).join("")}</div>` : emptyState("没有符合条件的故事。")}
    </section>`;
}

function renderFamilyStory(storyId) {
  const story = findFamilyStory(storyId);
  if (!story) return errorView("没有找到这条共享故事。");
  const assets = familyStoryAssets(story.storyId);
  const audio = assets.find((asset) => asset.kind === "audio");
  const photos = assets.filter((asset) => asset.kind === "photo");
  const responses = state.family.responses.filter((item) => item.storyId === story.storyId);
  const can = { ...FAMILY_PERMISSIONS, ...(story.permissions || {}) };
  return `
    <section class="stack-lg family-view story-detail" aria-labelledby="family-story-title">
      <div class="action-row">
        <div><p class="eyebrow">${escapeHtml(story.ownerDisplayName || "长辈")} 分享 · ${escapeHtml(story.timeInfo || "时间未写")}</p><h2 class="view-title" id="family-story-title" data-page-title>${escapeHtml(story.title)}</h2></div>
        <button class="secondary" type="button" data-action="family-toggle-favorite" data-story-id="${story.storyId}">${story.favorite ? "取消收藏" : "收藏"}</button>
      </div>
      <div class="two-col">
        <article class="panel stack">
          ${photos.length ? `<div class="story-photo-strip">${photos.map((photo) => `<figure class="story-cover"><img src="${assetUrl(photo, "preview")}" alt="${escapeAttr(photo.caption || story.title)}"></figure>`).join("")}</div>` : ""}
          ${audio && can.canPlayAudio ? renderAudio(assetUrl(audio), audio.duration) : `<p class="notice warning">这条故事没有可播放录音，或长辈未开放播放。</p>`}
          <div class="story-body">${escapeHtml(story.text || "这条故事暂时只有原声或照片。").replace(/\n/g, "<br>")}</div>
          <ul class="meta-list">
            ${story.people ? `<li class="badge">人物：${escapeHtml(story.people)}</li>` : ""}
            ${story.place ? `<li class="badge">地点：${escapeHtml(story.place)}</li>` : ""}
            ${story.theme ? `<li class="badge">${escapeHtml(story.theme)}</li>` : ""}
          </ul>
          <div class="inline-actions">
            ${can.canAddTextResponse || can.canAddVoiceResponse || can.canAddPhoto || can.canAddPerspective ? `<button type="button" data-action="family-respond" data-story-id="${story.storyId}">回应这条故事</button>` : ""}
            <button class="secondary" type="button" data-action="family-ask-question" data-story-id="${story.storyId}">我想继续听这个</button>
          </div>
        </article>
        <aside class="panel stack">
          <h3 class="section-title">我的回应</h3>
          ${responses.length ? `<ul class="response-list">${responses.map(renderFamilyResponseItem).join("")}</ul>` : `<p class="muted">还没有回应。回应不会修改长辈的原故事。</p>`}
        </aside>
      </div>
    </section>`;
}

function renderFamilyRespond(storyId) {
  const story = findFamilyStory(storyId);
  if (!story) return errorView("没有找到要回应的故事。");
  const can = { ...FAMILY_PERMISSIONS, ...(story.permissions || {}) };
  return `
    <section class="stack-lg family-view" aria-labelledby="family-respond-title">
      <div><p class="eyebrow">F06 回应编辑</p><h2 class="view-title" id="family-respond-title" data-page-title>正在回应《${escapeHtml(story.title)}》</h2></div>
      <form class="panel stack" data-family-respond-form data-story-id="${story.storyId}">
        <label>回应文字
          <textarea data-family-response-field="text" ${can.canAddTextResponse ? "" : "disabled"} placeholder="写下你听完后想到的一句话、一个细节，或不同记忆。"></textarea>
        </label>
        <label><input type="checkbox" data-family-response-field="perspective" ${can.canAddPerspective ? "" : "disabled"}> 这是补充视角，不覆盖原故事</label>
        <label>补充照片
          <input type="file" accept="image/*" data-family-photo ${can.canAddPhoto ? "" : "disabled"}>
        </label>
        <p class="muted">保存后仍在本设备。需要点“生成回应包”交还给长辈。</p>
        <div class="inline-actions">
          <button type="button" data-action="family-save-response" data-story-id="${story.storyId}">保存回应</button>
          <button class="secondary" type="button" data-action="family-record-start" data-story-id="${story.storyId}" ${can.canAddVoiceResponse ? "" : "disabled"}>开始录语音</button>
          <button class="ghost" type="button" data-action="family-record-stop" data-story-id="${story.storyId}" ${can.canAddVoiceResponse ? "" : "disabled"}>保存语音回应</button>
        </div>
      </form>
    </section>`;
}

function renderFamilyTogether() {
  const audioStories = state.family.stories.filter((story) => familyStoryAssets(story.storyId).some((asset) => asset.kind === "audio"));
  return `
    <section class="stack-lg family-view" aria-labelledby="family-together-title">
      <div><p class="eyebrow">F08-F10 一起回忆</p><h2 class="view-title" id="family-together-title" data-page-title>问题、视角和播放清单</h2></div>
      <div class="two-col">
        <section class="panel stack">
          <h3 class="section-title">想听的问题</h3>
          <label>写一个想请长辈继续讲的问题<textarea data-family-question-text placeholder="例如：这张照片里另一个人是谁？"></textarea></label>
          <button type="button" data-action="family-save-question">保存问题</button>
          ${state.family.questions.length ? `<ul class="response-list">${state.family.questions.slice(0, 8).map((item) => `<li><strong>${escapeHtml(item.text)}</strong><p class="muted">${escapeHtml(item.storyTitle || "未关联故事")}</p></li>`).join("")}</ul>` : `<p class="muted">问题会进入回应包，长辈导入后能看到。</p>`}
        </section>
        <section class="panel stack">
          <h3 class="section-title">播放清单</h3>
          <p>把有原声的故事排成一次家庭回顾。播放只在当前设备进行。</p>
          <button type="button" data-action="family-build-playlist">生成本地播放清单</button>
          ${audioStories.length ? `<div class="stack">${audioStories.slice(0, 6).map((story) => `<button class="ghost" type="button" data-family-play-story="${story.storyId}">${escapeHtml(story.title)}</button>`).join("")}</div>` : `<p class="muted">导入带录音的故事后，会显示在这里。</p>`}
        </section>
      </div>
      <section class="panel stack">
        <h3 class="section-title">不同视角库</h3>
        ${state.family.responses.filter((item) => item.perspective).length ? `<ul class="response-list">${state.family.responses.filter((item) => item.perspective).map(renderFamilyResponseItem).join("")}</ul>` : `<p class="muted">勾选“补充视角”的回应会汇总在这里。</p>`}
      </section>
    </section>`;
}

function renderFamilyExport() {
  const pending = state.family.responses.filter((item) => item.status !== "exported");
  return `
    <section class="stack-lg family-view" aria-labelledby="family-export-title">
      <div><p class="eyebrow">F11 回应包导出</p><h2 class="view-title" id="family-export-title" data-page-title>生成交还给长辈的回应包</h2></div>
      <section class="panel stack">
        <p>回应包只是一份本地 JSON 文件。生成后请用你选择的方式交给长辈导入，本应用只提示文件已生成。</p>
        <button type="button" data-action="family-export-responses">生成回应包</button>
        <p class="muted">待导出回应：${pending.length} 条。</p>
      </section>
      ${pending.length ? `<ul class="response-list">${pending.map(renderFamilyResponseItem).join("")}</ul>` : emptyState("当前没有待导出的回应。")}
    </section>`;
}

function renderFamilyRecords() {
  return `
    <section class="stack-lg family-view" aria-labelledby="family-record-title">
      <div><p class="eyebrow">F12 导入导出记录</p><h2 class="view-title" id="family-record-title" data-page-title>本设备文件记录</h2></div>
      <section class="panel stack">${renderPackageList()}</section>
    </section>`;
}

function renderFamilySettings() {
  const profile = state.family.profile;
  return `
    <section class="stack-lg family-view" aria-labelledby="family-settings-title">
      <div><p class="eyebrow">F13 家人端设置</p><h2 class="view-title" id="family-settings-title" data-page-title>我的家人端</h2></div>
      <section class="panel stack">
        <h3 class="section-title">当前资料</h3>
        <p>${escapeHtml(profile?.displayName || "未设置")} ${profile?.relation ? `· ${escapeHtml(profile.relation)}` : ""}</p>
        <button type="button" data-action="family-edit-profile">编辑资料</button>
      </section>
      <section class="panel stack">
        <h3 class="section-title">文件交换</h3>
        <div class="grid">
          <button type="button" data-action="family-go-import">导入故事包</button>
          <button class="secondary" type="button" data-action="family-go-export">生成回应包</button>
          <button class="secondary" type="button" data-action="family-go-records">查看记录</button>
        </div>
        <p class="muted">当前只做本地文件交换，不提供在线状态或远程家庭权限。</p>
      </section>
    </section>`;
}

function renderFamilySession(sessionId) {
  const session = state.family.sessions.find((item) => item.id === sessionId);
  if (!session) return errorView("这次同机回应已经结束或不存在。");
  return renderFamilyStory(session.storyId);
}

async function renderPlayback() {
  const stories = (await publishedStories()).filter((story) => !story.hiddenFromPlayback);
  if (!stories.length) {
    app.innerHTML = `<section class="stack">${emptyState("还没有可播放的故事。先保存一条故事，就可以一起慢慢看。")}</section>`;
    return;
  }
  state.playbackIndex = Math.min(state.playbackIndex, stories.length - 1);
  const story = stories[state.playbackIndex];
  const assets = await storyAssets(story.id);
  const photo = assets.find((asset) => asset.kind === "photo");
  const audio = assets.find((asset) => asset.kind === "audio");
  app.innerHTML = `
    <section class="stack-lg" aria-labelledby="playback-title">
      <div class="playback-stage">
        ${photo ? `<img src="${assetUrl(photo, "preview")}" alt="">` : ""}
        <div class="playback-caption">
          <p>${state.playbackIndex + 1} / ${stories.length}</p>
          <h2 id="playback-title">${escapeHtml(story.title || "未命名故事")}</h2>
          ${state.subtitles ? `<p>${escapeHtml(story.text || story.originalText || "这段故事保留了原声。")}</p>` : ""}
          ${audio ? renderAudio(assetUrl(audio), audio.duration) : ""}
        </div>
      </div>
      <div class="hero-actions">
        <button type="button" data-action="playback-prev">上一条</button>
        <button type="button" data-action="playback-next">下一条</button>
        <button class="secondary" type="button" data-action="toggle-subtitles">${state.subtitles ? "关闭字幕" : "打开字幕"}</button>
        <button class="ghost" type="button" data-route="story" data-id="${story.id}">查看详情</button>
      </div>
      <p class="soft-panel">播放结束后，可以和家人聊聊这张照片或这段声音。背景音乐默认关闭，不盖过原声。</p>
    </section>`;
}

async function renderExport() {
  const published = await publishedStories();
  app.innerHTML = `
    <section class="stack-lg" aria-labelledby="export-title">
      <div><p class="eyebrow">数据可带走</p><h2 class="view-title" id="export-title">导出与备份</h2></div>
      <div class="grid">
        <article class="panel stack"><h3>完整 JSON 备份</h3><p>包含故事、设置、章节、回应，以及可恢复的照片和录音数据。</p><button type="button" data-action="export-json">导出完整备份</button></article>
        <article class="panel stack"><h3>媒体 ZIP</h3><p>导出原始照片、录音和清单，适合长期保存。</p><button type="button" data-action="export-media">导出媒体 ZIP</button></article>
        <article class="panel stack"><h3>打印友好版</h3><p>打开新页面，可直接打印或另存为 PDF。</p><button type="button" data-action="print-html">打开打印版</button></article>
        <article class="panel stack"><h3>导入备份</h3><p>导入前会扫描版本与冲突。默认合并，不直接覆盖。</p><input type="file" accept="application/json" data-import-json></article>
      </div>
      <section class="panel stack"><h3 class="section-title">可导出单条故事图片</h3>${published.length ? `<div class="grid">${published.slice(0, 6).map(renderStoryCard).join("")}</div>` : emptyState("还没有故事可以导出。")}</section>
    </section>`;
}

async function renderSettings() {
  const usage = await estimateStorage();
  app.innerHTML = `
    <section class="stack-lg" aria-labelledby="settings-title">
      <div><p class="eyebrow">字号、朗读、隐私和清理</p><h2 class="view-title" id="settings-title">我的设置</h2></div>
      <form class="panel stack" data-form="settings">
        <label>字号
          <select data-setting="fontScale">
            <option value="normal" ${state.settings.fontScale === "normal" ? "selected" : ""}>标准</option>
            <option value="large" ${state.settings.fontScale === "large" ? "selected" : ""}>大</option>
            <option value="xlarge" ${state.settings.fontScale === "xlarge" ? "selected" : ""}>特大</option>
          </select>
        </label>
        <label><input type="checkbox" data-setting="contrast" ${state.settings.contrast === "high" ? "checked" : ""}> 高对比度</label>
        <label><input type="checkbox" data-setting="reduceMotion" ${state.settings.reduceMotion ? "checked" : ""}> 减少动画</label>
        <label><input type="checkbox" data-setting="readAloud" ${state.settings.readAloud ? "checked" : ""}> 显示朗读按钮</label>
        <label><input type="checkbox" data-setting="soundFeedback" ${state.settings.soundFeedback ? "checked" : ""}> 保存成功提示音</label>
      </form>
      <section class="panel stack">
        <h3 class="section-title">保存与恢复</h3>
        <p>这些内容保存在当前浏览器。建议定期保存全部回忆，并另外保存照片和声音。</p>
        <div class="grid">
          <button type="button" data-action="export-json">保存全部回忆</button>
          <button class="secondary" type="button" data-action="export-media">保存照片和声音</button>
          <button class="secondary" type="button" data-action="print-html">制作打印回忆册</button>
          <label>恢复以前的回忆
            <input type="file" accept="application/json" data-import-json>
          </label>
        </div>
      </section>
      <section class="panel stack">
        <h3 class="section-title">本地存储占用</h3>
        <p>照片：${formatBytes(usage.photos)}　录音：${formatBytes(usage.audio)}　其他：${formatBytes(usage.other)}</p>
        ${usage.quota ? `<p>浏览器估算已用 ${formatBytes(usage.usage)} / 可用 ${formatBytes(usage.quota)}</p>` : ""}
        <div class="hero-actions">
          <button class="danger" type="button" data-action="delete-all">删除本设备全部数据</button>
        </div>
      </section>
      <section class="panel stack">
        <h3 class="section-title">产品边界</h3>
        <p>首版没有账号、服务器、远程家庭共享、医疗判断、自动人脸识别或声音克隆。所有新故事默认仅自己可见。</p>
      </section>
    </section>`;
}

async function onClick(event) {
  const button = event.target.closest("button, a");
  if (!button) return;
  if (button.dataset.href) {
    location.hash = button.dataset.href;
    return;
  }
  const route = button.dataset.route;
  if (route) {
    navigate(route, button.dataset.id || "");
    return;
  }
  const action = button.dataset.action;
  const familyPlayStoryId = button.dataset.familyPlayStory;
  if (!action && !familyPlayStoryId) return;
  try {
    if (familyPlayStoryId) {
      await markFamilyStoryPatch(familyPlayStoryId, { listenedAt: nowIso() });
      navigateFamily(`story/${familyPlayStoryId}`);
      return;
    }
    if (action === "finish-welcome") await finishWelcome();
    if (action === "start-draft") await startDraft(button.dataset.mode);
    if (action === "change-question") {
      const result = changeQuestion();
      toast(result.message);
      await renderToday();
    }
    if (action === "later-question") laterQuestion();
    if (action === "read-question") speak(currentQuestion().text);
    if (action === "record-start") await startRecording(button.dataset.storyId);
    if (action === "record-pause") state.recorder?.pause();
    if (action === "record-resume") state.recorder?.resume();
    if (action === "record-stop") await stopRecording(button.dataset.storyId);
    if (action === "response-record-start") await startResponseRecording(button.dataset.storyId);
    if (action === "response-record-stop") await stopResponseRecording(button.dataset.storyId);
    if (action === "delete-asset") await deleteAsset(button.dataset.assetId);
    if (action === "rotate-photo") await rotatePhoto(button.dataset.assetId);
    if (action === "to-review") await toReview(button.dataset.storyId);
    if (action === "use-title") await useTitle(button.dataset.title);
    if (action === "publish-story") await confirmPublish(button.dataset.storyId);
    if (action === "edit-story") { state.editingStory = button.dataset.storyId; await renderStoryDetailV21(); }
    if (action === "finish-edit-story") { state.editingStory = ""; toast("已经保留修改。"); await renderStoryDetailV21(); }
    if (action === "add-response") await saveTextResponse(button.dataset.storyId);
    if (action === "download-story-image") await downloadStoryAction(button.dataset.storyId);
    if (action === "share-story") await shareStory(button.dataset.storyId);
    if (action === "export-story-package") await exportCurrentStoryPackage(button.dataset.storyId);
    if (action === "start-family-session") await startTempFamilySession(button.dataset.storyId);
    if (action === "delete-story") await deleteStoryAction(button.dataset.storyId);
    if (action === "add-chapter") await addChapter();
    if (action === "make-local-invite") makeLocalInvite();
    if (action === "playback-prev") { state.playbackIndex = Math.max(0, state.playbackIndex - 1); await renderPlayback(); }
    if (action === "playback-next") { state.playbackIndex += 1; await renderPlayback(); }
    if (action === "toggle-subtitles") { state.subtitles = !state.subtitles; await renderPlayback(); }
    if (action === "export-json") { await downloadJsonBackup(); toast("完整备份已生成，请自己保存好。"); }
    if (action === "export-media") { const info = await downloadMediaZip(); toast(`媒体 ZIP 已生成：${info.count} 个媒体文件，${info.size}`); }
    if (action === "print-html") await openPrintPage();
    if (action === "delete-all") await deleteAllData();
    if (action === "family-start") navigateFamily(state.family.profile ? "home" : "profile");
    if (action === "family-save-profile") { await saveFamilyProfile(); navigateFamily("import"); }
    if (action === "family-go-import") navigateFamily("import");
    if (action === "family-view-stories") navigateFamily("stories");
    if (action === "family-open-story") { await markFamilyStoryPatch(button.dataset.storyId, { listenedAt: nowIso() }); navigateFamily(`story/${button.dataset.storyId}`); }
    if (action === "family-respond") navigateFamily(`respond/${button.dataset.storyId}`);
    if (action === "family-save-response") await saveFamilyResponse(button.dataset.storyId);
    if (action === "family-record-start") await startFamilyRecording(button.dataset.storyId);
    if (action === "family-record-stop") await stopFamilyRecording(button.dataset.storyId);
    if (action === "family-toggle-favorite") { const story = findFamilyStory(button.dataset.storyId); await markFamilyStoryPatch(button.dataset.storyId, { favorite: !story?.favorite }); await renderFamilyApp(); }
    if (action === "family-ask-question") {
      const story = findFamilyStory(button.dataset.storyId);
      await putOne("questionRequests", { id: uid("question"), text: `想继续听《${story?.title || "这条故事"}》`, storyId: button.dataset.storyId, storyTitle: story?.title || "", authorProfileId: state.family.profile?.id || "", status: "ready", createdAt: nowIso(), updatedAt: nowIso() });
      toast("问题已保存，会进入回应包。");
    }
    if (action === "family-save-question") await saveFamilyQuestion();
    if (action === "family-build-playlist") { await putOne("playbackLists", { id: uid("playback_list"), title: "本地回顾清单", storyIds: state.family.stories.map((story) => story.storyId), createdAt: nowIso(), updatedAt: nowIso() }); toast("本地播放清单已生成。"); }
    if (action === "family-export-responses") await exportFamilyResponses();
    if (action === "family-go-export") navigateFamily("export");
    if (action === "family-go-records") navigateFamily("records");
    if (action === "family-edit-profile") navigateFamily("profile");
  } catch (error) {
    toast(error.message || "操作没有完成，请稍后再试。", true);
  }
}

async function onInput(event) {
  const el = event.target;
  if (el.dataset.field) {
    const form = el.closest("[data-story-id]");
    if (!form) return;
    const value = fieldValue(el);
    const patch = { [el.dataset.field]: value };
    if (el.dataset.field === "chapterIds") patch.chapterIds = [...el.selectedOptions].map((option) => option.value);
    await saveStoryPatch(form.dataset.storyId, patch);
  }
  if (el.dataset.filter) {
    const key = el.dataset.filter;
    const value = el.type === "checkbox" ? el.checked : el.value;
    const selection = captureSelection(el);
    state.filter[key] = value;
    await renderLibrary();
    restoreFieldFocus("data-filter", key, selection);
  }
  if (el.dataset.familyFilter) {
    const key = el.dataset.familyFilter;
    const selection = captureSelection(el);
    state.family.filter[key] = el.value;
    await renderFamilyApp();
    restoreFieldFocus("data-family-filter", key, selection);
  }
  if (el.dataset.setting) {
    const key = el.dataset.setting;
    if (key === "contrast") state.settings.contrast = el.checked ? "high" : "normal";
    else state.settings[key] = el.type === "checkbox" ? el.checked : el.value;
    await saveSettings(state.settings);
    applySettings();
  }
  if (el.dataset.chapterField) {
    const chapter = await getOne("chapters", el.dataset.chapterId);
    if (!chapter) return;
    const value = el.type === "checkbox" ? el.checked : el.value;
    await putOne("chapters", { ...chapter, [el.dataset.chapterField]: value, updatedAt: nowIso() });
  }
}

async function onChange(event) {
  const el = event.target;
  try {
    if ("photoInput" in el.dataset) await handlePhotoInput(el);
    if ("importJson" in el.dataset) await handleImport(el);
    if ("familyImport" in el.dataset) await handleFamilyImport(el);
  } catch (error) {
    toast(error.message || "文件处理没有完成，请换一个文件再试。", true);
  }
}

async function finishWelcome() {
  const form = document.querySelector("[data-form='welcome']");
  const data = new FormData(form);
  state.settings = {
    ...state.settings,
    userMode: data.get("userMode") || "self",
    fontScale: data.get("fontScale") || "large",
    readAloud: data.has("readAloud"),
    soundFeedback: data.has("soundFeedback"),
    onboarded: true
  };
  await saveSettings(state.settings);
  applySettings();
  toast("设置已保存。今天从一个小问题开始。");
  navigate("today");
}

async function startDraft(mode) {
  const draft = await createDraft({ questionId: currentQuestion().id, mode });
  navigate("compose", draft.id);
}

function laterQuestion() {
  const q = currentQuestion();
  const later = JSON.parse(localStorage.getItem("ylv_later_questions") || "[]");
  if (!later.includes(q.id)) later.push(q.id);
  localStorage.setItem("ylv_later_questions", JSON.stringify(later));
  toast("这个问题已经为您留着。今天不想说也没关系。");
}

async function startRecording(storyId) {
  state.recorder?.cancel();
  state.recorder = new RecorderSession({
    onState: updateRecordState,
    onTick: (seconds) => setText("#record-time", formatDuration(seconds))
  });
  await state.recorder.start();
}

async function stopRecording(storyId) {
  const result = await state.recorder?.stop();
  if (!result?.blob?.size) throw new Error("没有录到声音。可以再试一次，或先写几句话。");
  const asset = {
    id: uid("audio"),
    storyId,
    kind: "audio",
    blob: result.blob,
    duration: result.duration,
    mimeType: result.mimeType,
    size: result.blob.size,
    fileName: `recording_${Date.now()}.webm`,
    createdAt: nowIso()
  };
  await putOne("assets", asset);
  await saveStoryPatch(storyId, { hasAudio: true });
  beep();
  toast("原声已经保存到本设备。");
  await renderCompose();
}

async function startResponseRecording(storyId) {
  state.responseRecorder?.cancel();
  state.responseRecorder = new RecorderSession();
  await state.responseRecorder.start();
  toast("正在录语音回应。说完后点“保存语音回应”。");
}

async function stopResponseRecording(storyId) {
  const result = await state.responseRecorder?.stop();
  if (!result?.blob?.size) throw new Error("没有录到语音回应。");
  const asset = {
    id: uid("response_audio"),
    storyId,
    kind: "response-audio",
    blob: result.blob,
    duration: result.duration,
    mimeType: result.mimeType,
    size: result.blob.size,
    fileName: `response_${Date.now()}.webm`,
    createdAt: nowIso()
  };
  await putOne("assets", asset);
  await addResponse({ storyId, type: "audio", audioId: asset.id, authorName: responseField("authorName"), relation: responseField("relation"), text: responseField("text") || "留下了一段语音回应。", perspective: responseField("perspective") });
  toast("语音回应已保存。");
  await renderStoryDetailV21();
}

function updateRecordState(recordState) {
  const node = document.querySelector("#record-state");
  if (!node) return;
  node.classList.toggle("is-recording", recordState === "recording");
  node.textContent = {
    idle: "未开始录音",
    recording: "正在录音，您可以慢慢说",
    paused: "已经暂停，刚才说的内容还在",
    saved: "录音已保存"
  }[recordState] || "录音状态已变化";
}

async function handlePhotoInput(input) {
  const file = input.files?.[0];
  if (!file) return;
  if (!isImageFile(file)) throw new Error("这不是可用的照片格式，请换一张图片。");
  toast(file.size > 8 * 1024 * 1024 ? "照片较大，正在生成压缩预览，原图仍会保留。" : "正在保存照片预览……");
  const preview = await makeImagePreview(file);
  const asset = {
    id: uid("photo"),
    storyId: input.dataset.storyId,
    kind: "photo",
    originalBlob: file,
    previewBlob: preview.previewBlob,
    mimeType: file.type,
    size: file.size,
    fileName: file.name,
    width: preview.width,
    height: preview.height,
    rotation: 0,
    createdAt: nowIso()
  };
  await putOne("assets", asset);
  await saveStoryPatch(input.dataset.storyId, { hasPhoto: true });
  toast("照片已经保存到本设备。");
  await renderCompose();
}

async function deleteAsset(assetId) {
  if (!await confirmDialog("删除这项内容？", "删除后会从本设备移除。建议重要内容先保存全部回忆。")) return;
  const asset = await getOne("assets", assetId);
  if (!asset) throw new Error("没有找到这项内容。");
  await deleteOne("assets", assetId);
  if (asset.storyId && (asset.kind === "photo" || asset.kind === "audio")) {
    const story = await getOne("stories", asset.storyId);
    if (story) {
      const remaining = await storyAssets(asset.storyId);
      const flag = asset.kind === "photo" ? "hasPhoto" : "hasAudio";
      await saveStoryPatch(asset.storyId, { [flag]: remaining.some((item) => item.kind === asset.kind) });
    }
  }
  toast("已删除。");
  await render();
}

async function rotatePhoto(assetId) {
  const asset = await getOne("assets", assetId);
  await putOne("assets", { ...asset, rotation: ((asset.rotation || 0) + 90) % 360 });
  await renderCompose();
}

async function toReview(storyId) {
  await moveToReview(storyId);
  toast("整理建议已生成，请确认事实。");
  navigate("review", storyId);
}

async function useTitle(title) {
  const form = document.querySelector("[data-story-id]");
  if (!form) return;
  await saveStoryPatch(form.dataset.storyId, { title });
  await renderReview();
}

async function confirmPublish(storyId) {
  await publishStory(storyId);
  beep();
  toast("原声、照片和故事已经保存到回忆库。");
  navigate("story", storyId);
}

async function saveTextResponse(storyId) {
  await addResponse({ storyId, authorName: responseField("authorName"), relation: responseField("relation"), text: responseField("text"), perspective: responseField("perspective") });
  toast("家人回应已保存，不会覆盖原文。");
  await renderStoryDetailV21();
}

async function downloadStoryAction(storyId) {
  const story = await getOne("stories", storyId);
  await downloadStoryImage(story);
  toast("故事图片已生成。");
}

async function shareStory(storyId) {
  const story = await getOne("stories", storyId);
  const text = `${story.title || "岁月留声故事"}\n${story.text || story.originalText || ""}`;
  if (navigator.share) await navigator.share({ title: story.title || "岁月留声故事", text });
  else {
    await navigator.clipboard?.writeText(text);
    downloadBlob(new Blob([text], { type: "text/plain;charset=utf-8" }), `${story.title || "故事"}.txt`);
  }
  toast("已准备好分享内容。对方只能看到这次选择的故事。");
}

async function deleteStoryAction(storyId) {
  if (!await confirmDialog("删除这条故事？", "删除后这段内容将从本设备移除。您也可以先保存全部回忆。")) return;
  await deleteStoryCascade(storyId);
  toast("故事已从本设备删除。");
  navigate("library");
}

async function addChapter() {
  const name = prompt("新章节名称", "新的章节");
  if (!name) return;
  await putOne("chapters", { id: uid("chapter"), name, order: state.chapters.length + 1, description: "", hidden: false, createdAt: nowIso(), updatedAt: nowIso() });
  await renderChapters();
}

function makeLocalInvite() {
  const output = document.querySelector("#invite-output");
  output.classList.remove("hidden");
  output.textContent = "请先看/听我选择的这一条故事，再留下具体回应。当前是本地版，没有远程云同步；不要转发我没有选择分享的内容。";
}

async function openPrintPage() {
  const stories = (await publishedStories()).filter((story) => !story.hiddenFromPlayback);
  const assetsByStory = new Map();
  const responsesByStory = new Map();
  for (const story of stories) {
    assetsByStory.set(story.id, await storyAssets(story.id));
    responsesByStory.set(story.id, await storyResponses(story.id));
  }
  const html = await buildPrintHtml({ stories, assetsByStory, responsesByStory, chapters: state.chapters });
  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  window.open(url, "_blank", "noopener");
  toast("打印版已打开，可用浏览器打印或另存为 PDF。");
}

async function handleImport(input) {
  const file = input.files?.[0];
  if (!file) return;
  const text = await file.text();
  const backup = JSON.parse(text);
  if (backup.packageType === "family-response") {
    const report = await importFamilyResponsePackageToElder(backup);
    toast(`回应包已导入：新增 ${report.added}，跳过 ${report.skipped}。`);
    await refreshData();
    navigate("family");
    return;
  }
  const report = await importJsonBackup(backup, { merge: true });
  toast(`导入完成：新增 ${report.added}，更新 ${report.updated}，跳过 ${report.skipped}，冲突 ${report.conflicts}。`);
  await refreshData();
  navigate("library");
}

async function deleteAllData() {
  if (!await confirmDialog("删除本设备全部数据？", "这是危险操作。请确认已经保存全部回忆；删除后本浏览器里的故事、照片和录音都会被清空。")) return;
  await Promise.all(["stories", "assets", "chapters", "responses", "people", "places", "shareRecords"].map(clearStore));
  localStorage.removeItem("ylv_active_draft");
  state.chapters = await seedChapters();
  toast("本设备数据已清空。");
  if (location.hash === "#settings") await renderFromHash();
  else navigate("settings");
}

async function saveFamilyProfile() {
  const fields = [...document.querySelectorAll("[data-family-profile]")];
  const current = state.family.profile || {};
  const profile = {
    id: current.id || uid("family_profile"),
    displayName: fields.find((el) => el.dataset.familyProfile === "displayName")?.value.trim() || "家人",
    relation: fields.find((el) => el.dataset.familyProfile === "relation")?.value.trim() || "",
    color: fields.find((el) => el.dataset.familyProfile === "color")?.value || "松绿",
    createdAt: current.createdAt || nowIso(),
    updatedAt: nowIso()
  };
  await putOne("familyProfiles", profile);
  localStorage.setItem(FAMILY_PROFILE_KEY, profile.id);
  state.family.profile = profile;
  toast("家人资料已保存。");
}

async function handleFamilyImport(input) {
  const file = input.files?.[0];
  if (!file) return;
  if (!file.name.toLowerCase().endsWith(".json")) throw new Error("当前离线版请导入 JSON 故事包。");
  const data = JSON.parse(await file.text());
  const report = await importStoryPackageForFamily(data, file.name);
  toast(`故事包已导入：${report.added} 条故事，${report.skipped} 条重复。`);
  await refreshFamilyData();
  navigateFamily("stories");
}

async function importStoryPackageForFamily(data, fileName = "") {
  const pack = normalizeStoryPackage(data, fileName);
  const existing = state.family.packages.find((item) => item.packageId === pack.packageId && item.packageType === "story-share");
  if (existing) return { added: 0, skipped: pack.stories.length };
  const sourceId = pack.sourceId || uid("imported_source");
  await putOne("importedSources", {
    id: sourceId,
    sourceId,
    ownerDisplayName: pack.ownerDisplayName || "长辈",
    packageId: pack.packageId,
    revision: pack.revision || pack.exportedAt || nowIso(),
    importedAt: nowIso()
  });
  let added = 0;
  let skipped = 0;
  for (const story of pack.stories) {
    const exists = await getOne("sharedStorySnapshots", story.storyId);
    if (exists && exists.snapshotRevision === story.snapshotRevision) {
      skipped += 1;
      continue;
    }
    await putOne("sharedStorySnapshots", {
      id: story.storyId,
      storyId: story.storyId,
      sourceId,
      ownerDisplayName: pack.ownerDisplayName || "长辈",
      title: story.title || "未命名故事",
      text: story.text || story.originalText || "",
      originalText: story.originalText || "",
      theme: story.theme || "",
      people: story.people || "",
      place: story.place || "",
      timeInfo: story.timeInfo || "",
      mediaRefs: story.mediaRefs || [],
      permissions: { ...FAMILY_PERMISSIONS, ...(pack.permissions || {}), ...(story.permissions || {}) },
      snapshotRevision: story.snapshotRevision || story.updatedAt || pack.revision || nowIso(),
      createdAt: story.createdAt || nowIso(),
      updatedAt: story.updatedAt || nowIso(),
      importedAt: nowIso(),
      favorite: exists?.favorite || false,
      listenedAt: exists?.listenedAt || ""
    });
    added += 1;
  }
  for (const asset of pack.assets || []) {
    await putOne("familyAssets", {
      ...asset,
      id: asset.id,
      storyId: asset.storyId,
      responseId: asset.responseId || "",
      blob: dataUrlToBlob(asset.blob),
      originalBlob: dataUrlToBlob(asset.originalBlob),
      previewBlob: dataUrlToBlob(asset.previewBlob),
      importedAt: nowIso()
    });
  }
  await putOne("packageRecords", {
    id: uid("package_record"),
    packageId: pack.packageId,
    packageType: "story-share",
    direction: "import",
    fileName,
    count: added,
    createdAt: nowIso(),
    importedAt: nowIso(),
    status: "done"
  });
  return { added, skipped };
}

function normalizeStoryPackage(data, fileName) {
  if (data?.packageType === "story-share" && Array.isArray(data.stories)) return data;
  if (data?.schemaVersion && Array.isArray(data.stories)) {
    const published = data.stories.filter((story) => story.status === "published" || !story.status);
    return {
      packageType: "story-share",
      packageId: `backup_${data.exportedAt || fileName || Date.now()}`,
      ownerDisplayName: data.settings?.ownerDisplayName || "长辈",
      exportedAt: data.exportedAt || nowIso(),
      revision: data.exportedAt || nowIso(),
      permissions: FAMILY_PERMISSIONS,
      stories: published.map((story) => ({
        storyId: story.id,
        title: story.title || "未命名故事",
        text: story.text || story.originalText || "",
        originalText: story.originalText || "",
        theme: story.theme || "",
        people: story.people || "",
        place: story.place || "",
        timeInfo: story.timeInfo || "",
        createdAt: story.createdAt,
        updatedAt: story.updatedAt,
        snapshotRevision: story.updatedAt || data.exportedAt,
        mediaRefs: (data.assets || []).filter((asset) => asset.storyId === story.id).map((asset) => asset.id)
      })),
      assets: (data.assets || []).filter((asset) => published.some((story) => story.id === asset.storyId))
    };
  }
  throw new Error("这不是有效的岁月留声故事包。");
}

async function saveFamilyResponse(storyId) {
  const story = findFamilyStory(storyId);
  if (!story) throw new Error("没有找到要回应的故事。");
  const text = familyResponseField("text");
  const perspective = familyResponseField("perspective");
  const photoInput = document.querySelector("[data-family-photo]");
  if (!text && !photoInput?.files?.length) throw new Error("请先写回应文字，或选择一张照片。");
  const responseId = uid("family_response");
  await putOne("familyResponses", familyResponseBase(story, responseId, {
    type: photoInput?.files?.length ? "photo" : "text",
    text,
    perspective
  }));
  if (photoInput?.files?.length) await saveFamilyPhotoAsset(photoInput.files[0], storyId, responseId);
  toast("回应已保存，尚未发送。需要生成回应包交还给长辈。");
  await refreshFamilyData();
  navigateFamily(`story/${storyId}`);
}

async function startFamilyRecording(storyId) {
  if (!supportsRecording()) throw new Error("当前浏览器不支持录音。");
  state.family.recordingStoryId = storyId;
  state.responseRecorder = new RecorderSession();
  await state.responseRecorder.start();
  toast("正在录语音回应，再点“保存语音回应”结束。");
}

async function stopFamilyRecording(storyId) {
  if (!state.responseRecorder) throw new Error("还没有开始录音。");
  const result = await state.responseRecorder.stop();
  state.responseRecorder = null;
  const story = findFamilyStory(storyId || state.family.recordingStoryId);
  if (!story) throw new Error("没有找到要回应的故事。");
  const responseId = uid("family_response");
  const audioId = uid("family_audio");
  await putOne("familyResponses", familyResponseBase(story, responseId, {
    type: "voice",
    text: familyResponseField("text"),
    audioId
  }));
  await putOne("familyAssets", {
    id: audioId,
    storyId: story.storyId,
    responseId,
    kind: "audio",
    fileName: "family-response.webm",
    mimeType: result.blob.type || "audio/webm",
    size: result.blob.size,
    duration: result.duration,
    blob: result.blob,
    createdAt: nowIso(),
    updatedAt: nowIso()
  });
  toast("语音回应已保存，生成回应包后可交还给长辈。");
  await refreshFamilyData();
  navigateFamily(`story/${story.storyId}`);
}

async function saveFamilyPhotoAsset(file, storyId, responseId) {
  const preview = await makeImagePreview(file);
  await putOne("familyAssets", {
    id: uid("family_photo"),
    storyId,
    responseId,
    kind: "photo",
    fileName: file.name,
    mimeType: file.type,
    size: file.size,
    blob: file,
    originalBlob: file,
    previewBlob: preview.previewBlob,
    createdAt: nowIso(),
    updatedAt: nowIso()
  });
}

function familyResponseBase(story, responseId, patch = {}) {
  const profile = state.family.profile || {};
  return {
    id: responseId,
    responseId,
    storyId: story.storyId,
    storyTitle: story.title,
    authorProfileId: profile.id || "",
    authorName: profile.displayName || "家人",
    relation: profile.relation || "",
    type: "text",
    text: "",
    audioId: "",
    photoId: "",
    perspective: false,
    revision: nowIso(),
    status: "ready",
    createdAt: nowIso(),
    updatedAt: nowIso(),
    ...patch
  };
}

async function exportFamilyResponses() {
  const responses = state.family.responses.filter((item) => item.status !== "exported");
  const questions = state.family.questions.filter((item) => item.status !== "exported");
  if (!responses.length && !questions.length) throw new Error("没有待导出的回应或问题。");
  const responseIds = new Set(responses.map((item) => item.responseId));
  const storyIds = new Set(responses.map((item) => item.storyId));
  const assets = state.family.assets.filter((asset) => responseIds.has(asset.responseId));
  const encodedAssets = [];
  for (const asset of assets) {
    encodedAssets.push({
      ...asset,
      blob: await blobToDataUrl(asset.blob),
      originalBlob: await blobToDataUrl(asset.originalBlob),
      previewBlob: await blobToDataUrl(asset.previewBlob)
    });
  }
  const pack = {
    packageType: "family-response",
    schemaVersion: "family-response-1.0.0",
    packageId: `family_response_${Date.now().toString(36)}`,
    exportedAt: nowIso(),
    authorProfile: state.family.profile,
    storyIds: [...storyIds],
    responses,
    questions,
    assets: encodedAssets,
    readme: "回应包已生成。请把这个本地 JSON 文件交给长辈导入；本应用不会自动发送。"
  };
  downloadBlob(new Blob([JSON.stringify(pack, null, 2)], { type: "application/json;charset=utf-8" }), `岁月留声_家人回应包_${dateStampLocal()}.json`);
  await Promise.all([
    ...responses.map((item) => putOne("familyResponses", { ...item, status: "exported", exportedAt: nowIso(), updatedAt: nowIso() })),
    ...questions.map((item) => putOne("questionRequests", { ...item, status: "exported", exportedAt: nowIso(), updatedAt: nowIso() })),
    putOne("packageRecords", { id: uid("package_record"), packageId: pack.packageId, packageType: "family-response", direction: "export", count: responses.length + questions.length, createdAt: nowIso(), status: "done" })
  ]);
  toast("回应包已生成，请用你选择的方式交给长辈导入。");
  await refreshFamilyData();
}

async function importFamilyResponsePackageToElder(pack) {
  if (!pack || pack.packageType !== "family-response" || !Array.isArray(pack.responses)) throw new Error("这不是有效的家人回应包。");
  let added = 0;
  let skipped = 0;
  const assetsById = new Map((pack.assets || []).map((asset) => [asset.id, asset]));
  for (const item of pack.responses) {
    const existing = await getOne("responses", item.responseId);
    if (existing && existing.revision === item.revision) {
      skipped += 1;
      continue;
    }
    await putOne("responses", {
      id: item.responseId,
      storyId: item.storyId,
      authorName: item.authorName || pack.authorProfile?.displayName || "家人",
      relation: item.relation || pack.authorProfile?.relation || "",
      text: item.text || (item.type === "voice" ? "留下了一段语音回应。" : "补充了一张照片。"),
      perspective: !!item.perspective,
      audioId: item.audioId || "",
      revision: item.revision,
      sourcePackageId: pack.packageId,
      createdAt: item.createdAt || pack.exportedAt || nowIso(),
      updatedAt: nowIso()
    });
    for (const asset of [assetsById.get(item.audioId), ...(pack.assets || []).filter((asset) => asset.responseId === item.responseId && asset.kind === "photo")].filter(Boolean)) {
      await putOne("assets", {
        ...asset,
        id: asset.id,
        storyId: item.storyId,
        kind: asset.kind === "audio" ? "response-audio" : "family-photo",
        blob: dataUrlToBlob(asset.blob),
        originalBlob: dataUrlToBlob(asset.originalBlob),
        previewBlob: dataUrlToBlob(asset.previewBlob),
        createdAt: asset.createdAt || nowIso(),
        updatedAt: nowIso()
      });
    }
    added += 1;
  }
  for (const question of pack.questions || []) {
    const id = `question_${question.id || question.text}`;
    if (await getOne("responses", id)) {
      skipped += 1;
      continue;
    }
    await putOne("responses", {
      id,
      storyId: question.storyId,
      authorName: pack.authorProfile?.displayName || "家人",
      relation: pack.authorProfile?.relation || "",
      text: `想继续听的问题：${question.text}`,
      perspective: true,
      revision: question.updatedAt || pack.exportedAt,
      sourcePackageId: pack.packageId,
      createdAt: question.createdAt || nowIso(),
      updatedAt: nowIso()
    });
    added += 1;
  }
  return { added, skipped };
}

async function exportCurrentStoryPackage(storyId) {
  const story = await getOne("stories", storyId);
  if (!story) throw new Error("没有找到这条故事。");
  if (story.status && story.status !== "published") throw new Error("只有已保存到回忆库的故事才会生成给家人的故事包。");
  await downloadStorySharePackage(story, { ownerDisplayName: state.settings.ownerDisplayName || "长辈" });
  toast("给家人的故事包已生成。对方导入后才能本地回应。");
}

async function startTempFamilySession(storyId) {
  await exportCurrentStoryPackage(storyId);
  const session = { id: uid("temp_family_session"), storyId, startedAt: nowIso(), expiresAt: new Date(Date.now() + 36e5).toISOString() };
  await putOne("tempFamilySessions", session);
  toast("同机回应已准备好。请家人导入刚生成的故事包，或直接进入家人端导入。");
  navigateFamily("welcome");
}

async function saveFamilyQuestion() {
  const text = document.querySelector("[data-family-question-text]")?.value.trim();
  if (!text) throw new Error("请先写下想听的问题。");
  await putOne("questionRequests", {
    id: uid("question"),
    text,
    storyId: "",
    storyTitle: "",
    authorProfileId: state.family.profile?.id || "",
    status: "ready",
    createdAt: nowIso(),
    updatedAt: nowIso()
  });
  toast("问题已保存，会进入回应包。");
  await refreshFamilyData();
  navigateFamily("together");
}

async function markFamilyStoryPatch(storyId, patch) {
  const story = findFamilyStory(storyId);
  if (!story) return;
  await putOne("sharedStorySnapshots", { ...story, ...patch, updatedAt: nowIso() });
  await refreshFamilyData();
}

function findFamilyStory(storyId) {
  return state.family.stories.find((story) => story.storyId === storyId || story.id === storyId);
}

function familyStoryAssets(storyId) {
  return state.family.assets.filter((asset) => asset.storyId === storyId);
}

function familyResponseField(name) {
  const el = document.querySelector(`[data-family-response-field="${name}"]`);
  if (!el) return "";
  return el.type === "checkbox" ? el.checked : el.value.trim();
}

function renderFamilyStoryCard(story) {
  const photo = familyStoryAssets(story.storyId).find((asset) => asset.kind === "photo");
  const audio = familyStoryAssets(story.storyId).find((asset) => asset.kind === "audio");
  const responses = state.family.responses.filter((item) => item.storyId === story.storyId);
  return `
    <article class="story-card family-story-card">
      <div class="story-cover">${photo ? `<img src="${assetUrl(photo, "preview")}" alt="${escapeAttr(story.title)}">` : `<svg width="76" height="76" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-book"></use></svg>`}</div>
      <div class="story-card-body">
        <h3>${escapeHtml(story.title || "未命名故事")}</h3>
        <p>${escapeHtml((story.text || "长辈分享了一条故事。").slice(0, 72))}</p>
        <ul class="meta-list">
          ${audio ? `<li class="badge">可听原声</li>` : ""}
          ${responses.length ? `<li class="badge">${responses.length} 条回应</li>` : ""}
          ${story.favorite ? `<li class="badge">已收藏</li>` : ""}
        </ul>
        <div class="inline-actions">
          <button type="button" data-action="family-open-story" data-story-id="${story.storyId}">查看</button>
          <button class="secondary" type="button" data-action="family-respond" data-story-id="${story.storyId}">回应</button>
        </div>
      </div>
    </article>`;
}

function renderFamilyResponseItem(response) {
  const audio = response.audioId ? state.family.assets.find((asset) => asset.id === response.audioId) : null;
  const photos = state.family.assets.filter((asset) => asset.responseId === response.responseId && asset.kind === "photo");
  return `<li>
    <strong>${escapeHtml(response.authorName || "家人")}</strong>
    <span class="muted"> ${escapeHtml(response.relation || "")} ${response.perspective ? "· 补充视角" : ""} ${response.status === "exported" ? "· 已生成包" : "· 待生成包"}</span>
    <p>${escapeHtml(response.text || (response.type === "voice" ? "留下了一段语音回应。" : "补充了一张照片。"))}</p>
    ${audio ? renderAudio(assetUrl(audio), audio.duration) : ""}
    ${photos.length ? `<div class="story-photo-strip">${photos.map((photo) => `<figure class="story-cover"><img src="${assetUrl(photo, "preview")}" alt="家人补充照片"></figure>`).join("")}</div>` : ""}
  </li>`;
}

function renderPackageList(direction = "") {
  const records = direction ? state.family.packages.filter((item) => item.direction === direction) : state.family.packages;
  if (!records.length) return `<p class="muted">还没有文件记录。</p>`;
  return `<ul class="response-list">${records.map((item) => `<li><strong>${item.packageType === "family-response" ? "回应包" : "故事包"}</strong><p>${escapeHtml(item.direction === "export" ? "已生成" : "已导入")} · ${item.count || 0} 项 · ${new Date(item.createdAt || item.importedAt).toLocaleString("zh-CN")}</p></li>`).join("")}</ul>`;
}

function dateStampLocal() {
  return new Date().toISOString().slice(0, 10).replaceAll("-", "");
}

function renderStoryCard(story) {
  const photo = state.assets.find((asset) => asset.storyId === story.id && asset.kind === "photo");
  const audio = state.assets.find((asset) => asset.storyId === story.id && asset.kind === "audio");
  const responses = state.responses.filter((item) => item.storyId === story.id);
  return `
    <article class="story-card">
      <div class="story-cover">${photo ? `<img src="${assetUrl(photo, "preview")}" alt="${escapeAttr(story.title || "故事照片")}">` : `<svg width="76" height="76" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-book"></use></svg>`}</div>
      <div class="story-card-body">
        <h3>${escapeHtml(story.title || "未命名故事")}</h3>
        <p>${escapeHtml((story.text || story.originalText || "原声已经保存，文字以后再补。").slice(0, 72))}</p>
        <ul class="meta-list">
          <li class="badge">${escapeHtml(story.theme || "故事")}</li>
          ${audio ? `<li class="badge">有原声</li>` : ""}
          ${responses.length ? `<li class="badge">${responses.length} 条回应</li>` : ""}
        </ul>
        <div class="inline-actions">
          <button type="button" data-route="story" data-id="${story.id}">查看</button>
        </div>
      </div>
    </article>`;
}

function renderResponse(response, audioAsset) {
  return `<li>
    <strong>${escapeHtml(response.authorName || "家人")}</strong>
    <span class="muted"> ${escapeHtml(response.relation || "")} ${response.perspective ? "· 不同视角" : ""}</span>
    <p>${escapeHtml(response.text || "留下了一段语音回应。")}</p>
    ${audioAsset ? renderAudio(assetUrl(audioAsset), audioAsset.duration) : ""}
  </li>`;
}

function renderAudio(src, duration) {
  return `<div class="soft-panel stack"><audio controls preload="metadata" src="${src}"></audio><span class="muted">时长 ${formatDuration(duration || 0)}</span></div>`;
}

function emptyState(text) {
  return `<div class="panel stack"><p>${escapeHtml(text)}</p></div>`;
}

function errorView(message) {
  return `<section class="panel stack"><h2>遇到问题</h2><p>${escapeHtml(message)}</p><button type="button" data-route="today">回到今天</button></section>`;
}

function assetUrl(asset, prefer = "blob") {
  const key = `${asset.id}:${prefer}`;
  if (state.assetUrls.has(key)) return state.assetUrls.get(key);
  const blob = prefer === "preview" ? asset.previewBlob || asset.originalBlob || asset.blob : asset.blob || asset.originalBlob || asset.previewBlob;
  const url = objectUrl(blob);
  state.assetUrls.set(key, url);
  return url;
}

function applySettings() {
  document.body.classList.toggle("font-large", state.settings.fontScale === "large");
  document.body.classList.toggle("font-xlarge", state.settings.fontScale === "xlarge");
  document.body.classList.toggle("high-contrast", state.settings.contrast === "high");
  document.body.classList.toggle("reduce-motion", !!state.settings.reduceMotion);
}

function responseField(name) {
  const el = document.querySelector(`[data-response-field="${name}"]`);
  if (!el) return "";
  return el.type === "checkbox" ? el.checked : el.value.trim();
}

function fieldValue(el) {
  if (el.type === "checkbox") return el.checked;
  if (el.multiple) return [...el.selectedOptions].map((option) => option.value);
  return el.value;
}

function captureSelection(el) {
  if (typeof el.selectionStart !== "number") return null;
  return { start: el.selectionStart, end: el.selectionEnd };
}

function restoreFieldFocus(attribute, key, selection) {
  const el = document.querySelector(`[${attribute}="${key}"]`);
  if (!el) return;
  el.focus({ preventScroll: true });
  if (selection && typeof el.setSelectionRange === "function") {
    el.setSelectionRange(selection.start, selection.end);
  }
}

function setText(selector, value) {
  const node = document.querySelector(selector);
  if (node) node.textContent = value;
}

function greeting() {
  const hour = new Date().getHours();
  if (hour < 11) return "早上好";
  if (hour < 18) return "下午好";
  return "晚上好";
}

function statusText(status) {
  return { draft: "草稿", review: "等待确认", published: "已保存", archived: "已隐藏" }[status] || status;
}

function byCreated(a, b) {
  return new Date(a.createdAt) - new Date(b.createdAt);
}

function speak(text) {
  if (!("speechSynthesis" in window)) return toast("当前浏览器不支持朗读。");
  speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = "zh-CN";
  utterance.rate = .86;
  speechSynthesis.speak(utterance);
}

function beep() {
  if (!state.settings.soundFeedback) return;
  try {
    const audio = new AudioContext();
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.frequency.value = 520;
    gain.gain.value = .04;
    osc.connect(gain).connect(audio.destination);
    osc.start();
    setTimeout(() => { osc.stop(); audio.close(); }, 140);
  } catch {}
}

function toast(message, isError = false) {
  clearTimeout(toastNode._hideTimer);
  clearTimeout(toastNode._clearTimer);
  toastNode.textContent = message;
  toastNode.style.background = isError ? "var(--danger)" : "var(--text)";
  toastNode.classList.add("show");
  toastNode._hideTimer = setTimeout(() => toastNode.classList.remove("show"), isError ? 3600 : 2400);
  toastNode._clearTimer = setTimeout(() => {
    if (!toastNode.classList.contains("show")) toastNode.textContent = "";
  }, isError ? 3900 : 2700);
}

function confirmDialog(title, message) {
  const trigger = document.activeElement;
  return new Promise((resolve) => {
    dialogRoot.innerHTML = `
      <div class="dialog-backdrop" role="presentation">
        <section class="modal" role="dialog" aria-modal="true" aria-labelledby="dialog-title">
          <h2 id="dialog-title">${escapeHtml(title)}</h2>
          <p>${escapeHtml(message)}</p>
          <div class="hero-actions">
            <button type="button" data-dialog="ok">确认</button>
            <button class="ghost" type="button" data-dialog="cancel">取消</button>
          </div>
        </section>
      </div>`;
    const ok = dialogRoot.querySelector("[data-dialog='ok']");
    const cancel = dialogRoot.querySelector("[data-dialog='cancel']");
    ok.focus();
    ok.onclick = () => { dialogRoot.innerHTML = ""; trigger?.focus?.(); resolve(true); };
    cancel.onclick = () => { dialogRoot.innerHTML = ""; trigger?.focus?.(); resolve(false); };
  });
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

function escapeAttr(value) {
  return escapeHtml(value).replace(/`/g, "&#096;");
}
