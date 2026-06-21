import { QUESTIONS } from "../data/questions.js";
import { getAll, getOne, nowIso, putOne, uid } from "./storage.js";

export function currentQuestion() {
  const today = localDateKey();
  const stored = localStorage.getItem("ylv_current_question");
  const storedDate = localStorage.getItem("ylv_current_question_date");
  const index = stored ? QUESTIONS.findIndex((question) => question.id === stored) : -1;
  if (index >= 0 && storedDate === today) return QUESTIONS[index];
  const now = new Date();
  const dayNumber = Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000);
  const question = QUESTIONS[dayNumber % QUESTIONS.length];
  localStorage.setItem("ylv_current_question", question.id);
  localStorage.setItem("ylv_current_question_date", today);
  return question;
}

export function changeQuestion() {
  const today = localDateKey();
  const record = JSON.parse(localStorage.getItem("ylv_question_changes") || "{}");
  if (record.date !== today) {
    record.date = today;
    record.count = 0;
  }
  if (record.count >= 3) {
    return { ok: false, question: currentQuestion(), message: "今天已经换过几次了。这个问题会为您留着，也可以以后再说。" };
  }
  const current = currentQuestion();
  const nextIndex = (QUESTIONS.findIndex((item) => item.id === current.id) + 7 + record.count) % QUESTIONS.length;
  const next = QUESTIONS[nextIndex];
  record.count += 1;
  localStorage.setItem("ylv_question_changes", JSON.stringify(record));
  localStorage.setItem("ylv_current_question", next.id);
  localStorage.setItem("ylv_current_question_date", today);
  return { ok: true, question: next, message: "已换一个问题。想起多少说多少就好。" };
}

function localDateKey(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export async function createDraft({ questionId, mode = "text" } = {}) {
  const question = QUESTIONS.find((item) => item.id === questionId) || currentQuestion();
  const story = {
    id: uid("story"),
    title: "",
    status: "draft",
    createdAt: nowIso(),
    updatedAt: nowIso(),
    questionId: question.id,
    questionText: question.text,
    theme: question.theme,
    text: "",
    originalText: "",
    reviewText: "",
    timeInfo: "",
    timeType: "不确定",
    chapterIds: [],
    people: "",
    place: "",
    tags: [...question.tags],
    sensitivity: question.sensitivity,
    mode,
    isPrivate: true,
    hiddenFromPlayback: false,
    history: []
  };
  await putOne("stories", story);
  localStorage.setItem("ylv_active_draft", story.id);
  return story;
}

export async function activeDraft() {
  const id = localStorage.getItem("ylv_active_draft");
  if (!id) return null;
  const story = await getOne("stories", id);
  if (!story || !["draft", "review"].includes(story.status)) {
    localStorage.removeItem("ylv_active_draft");
    return null;
  }
  return story;
}

export async function saveStoryPatch(storyId, patch) {
  const story = await getOne("stories", storyId);
  if (!story) throw new Error("没有找到这条故事。");
  const next = { ...story, ...patch, updatedAt: nowIso() };
  if (patch.text || patch.originalText || patch.reviewText) {
    next.history = [...(story.history || []), { at: nowIso(), text: story.text || story.reviewText || story.originalText || "" }].slice(-8);
  }
  await putOne("stories", next);
  return next;
}

export async function moveToReview(storyId) {
  const story = await getOne("stories", storyId);
  if (!story) throw new Error("没有找到草稿。");
  const reviewText = story.reviewText || suggestReviewText(story);
  const title = story.title || suggestTitles(story)[0];
  return saveStoryPatch(storyId, { status: "review", reviewText, title });
}

export async function publishStory(storyId) {
  const story = await getOne("stories", storyId);
  if (!story) throw new Error("没有找到待确认故事。");
  const text = story.reviewText || story.text || story.originalText || "这段故事先保留原声，文字以后再慢慢补。";
  const title = story.title || suggestTitles(story)[0];
  const published = await saveStoryPatch(storyId, { status: "published", text, title });
  if (localStorage.getItem("ylv_active_draft") === storyId) localStorage.removeItem("ylv_active_draft");
  return published;
}

export function suggestTitles(story) {
  const source = [story.place, story.people, story.theme, story.questionText].filter(Boolean).join(" ");
  const first = story.originalText || story.reviewText || story.text || story.questionText || "一段回忆";
  const short = first.replace(/[，。！？\n\r]/g, " ").trim().slice(0, 14);
  const themeTitle = story.theme ? `${story.theme}里的一个片段` : "一段慢慢说的回忆";
  const placeTitle = story.place ? `关于${story.place}的记忆` : "";
  const peopleTitle = story.people ? `和${story.people}有关的故事` : "";
  return [...new Set([short || themeTitle, placeTitle, peopleTitle, themeTitle, source.slice(0, 14) || "今天留下的故事"].filter(Boolean))].slice(0, 3);
}

export function suggestReviewText(story) {
  const base = (story.originalText || story.text || "").trim();
  if (base) return base.replace(/\s+/g, " ").replace(/([。！？])\s+/g, "$1\n\n");
  return `这段回忆从这个问题开始：“${story.questionText || "今天想起了什么？"}”。\n\n原声已经保存，文字可以以后慢慢补。`;
}

export async function publishedStories() {
  const stories = await getAll("stories");
  return stories
    .filter((story) => story.status === "published")
    .sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
}

export async function drafts() {
  const stories = await getAll("stories");
  return stories
    .filter((story) => story.status === "draft" || story.status === "review")
    .sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
}

export function storyMatchesFilter(story, filter = {}) {
  const query = (filter.query || "").trim().toLowerCase();
  if (query) {
    const haystack = [story.title, story.text, story.originalText, story.people, story.place, story.theme, story.questionText].join(" ").toLowerCase();
    if (!haystack.includes(query)) return false;
  }
  if (filter.chapterId && !(story.chapterIds || []).includes(filter.chapterId)) return false;
  if (filter.theme && story.theme !== filter.theme) return false;
  if (filter.withPhoto && !story.hasPhoto) return false;
  return true;
}

export function chapterCounts(stories, chapters) {
  return chapters.map((chapter) => ({
    ...chapter,
    count: stories.filter((story) => (story.chapterIds || []).includes(chapter.id)).length
  }));
}

export function sensitivePrompt(questionOrStory) {
  const sensitivity = questionOrStory?.sensitivity || "普通";
  if (sensitivity === "高敏感") {
    return "这个问题可能让人想起不容易的事。您可以换一个，也可以以后再说；不回答不是失败。";
  }
  if (sensitivity === "轻敏感") {
    return "如果暂时不想说，可以只留下一句话或换一个问题。";
  }
  return "";
}

export async function addResponse({ storyId, authorName, relation, type = "text", text = "", audioId = "", perspective = false }) {
  const response = {
    id: uid("response"),
    storyId,
    authorName: authorName || "家人",
    relation: relation || "家人",
    type,
    text,
    audioId,
    perspective,
    createdAt: nowIso(),
    updatedAt: nowIso(),
    hidden: false
  };
  await putOne("responses", response);
  return response;
}
