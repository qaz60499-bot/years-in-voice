# 数据结构与迁移说明

当前 schemaVersion：`1.0.0`

当前 appVersion：`2.1.0`

数据库：`years-in-voice-db`

对象仓库：

| Store | 用途 |
|---|---|
| `stories` | 草稿、待确认故事、已发布故事 |
| `assets` | 录音、照片预览、照片原图、语音回应 |
| `settings` | 本地偏好设置 |
| `chapters` | 人生章节 |
| `responses` | 家庭文字/语音回应 |
| `people` | 预留人物数据 |
| `places` | 预留地点数据 |
| `shareRecords` | 二期云端分享记录预留，本地版不伪装远程分享 |

核心字段：

| 实体 | 关键字段 |
|---|---|
| Story | `id`, `title`, `status`, `createdAt`, `updatedAt`, `questionId`, `questionText`, `text`, `originalText`, `reviewText`, `timeInfo`, `chapterIds`, `people`, `place`, `history` |
| Asset | `id`, `storyId`, `kind`, `blob`, `originalBlob`, `previewBlob`, `duration`, `mimeType`, `size`, `fileName`, `rotation` |
| Chapter | `id`, `name`, `order`, `description`, `hidden` |
| Response | `id`, `storyId`, `authorName`, `relation`, `type`, `text`, `audioId`, `perspective` |
| Settings | `fontScale`, `contrast`, `reduceMotion`, `readAloud`, `soundFeedback`, `onboarded`, `userMode` |

故事状态：

| 状态 | 含义 |
|---|---|
| `draft` | 自动保存草稿，可恢复继续 |
| `review` | 已生成整理建议，等待本人确认 |
| `published` | 已进入回忆库 |
| `archived` | 预留，隐藏但不删除 |

备份格式：

- JSON 备份包含 `schemaVersion`、`appVersion`、`exportedAt`、结构化数据、设置、媒体清单、轻量 `checksum` 和 base64 媒体数据，可完整恢复。
- 媒体 ZIP 包含 `manifest.json`、`README.txt` 和 `media/` 下的照片/录音原始文件，用于长期保存和人工查看。

迁移策略：

- 未来升级数据库版本时，在 `storage.js` 的 `openDb()` 中增加 `onupgradeneeded` 分支。
- 导入时先检查 `schemaVersion`，默认合并而不是覆盖。相同 `id` 按更新时间判断，较旧数据会跳过。空库恢复时会先清理默认章节，避免备份章节重复。
