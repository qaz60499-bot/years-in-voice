# 家人端本地数据与文件交换协议

版本：V2.2

## IndexedDB

数据库：`years-in-voice-db`

新增对象仓库：

| Store | 用途 |
|---|---|
| `familyProfiles` | 家人端使用者资料：姓名、关系、代表颜色 |
| `importedSources` | 已导入的长辈故事包来源 |
| `sharedStorySnapshots` | 长辈分享给家人的故事快照 |
| `familyResponses` | 家人本地文字、语音、照片和补充视角回应 |
| `familyAssets` | 家人端导入的故事附件与新增回应附件 |
| `questionRequests` | 想请长辈继续讲的问题 |
| `playbackLists` | 家人端本地播放清单 |
| `packageRecords` | 故事包导入与回应包导出记录 |
| `tempFamilySessions` | 同设备临时回应会话记录 |

## 故事包

故事包为 JSON 文件，`packageType` 为 `story-share`。长辈端在故事详情页点击“生成给家人的故事包”得到。

关键字段：

| 字段 | 说明 |
|---|---|
| `packageId` | 本次导出的唯一包 ID |
| `ownerDisplayName` | 长辈显示名 |
| `permissions` | 查看、播放、文字回应、语音回应、照片、补充视角等权限 |
| `stories` | 共享故事快照，只包含本次选择的故事 |
| `assets` | 与故事关联的照片/录音 base64 数据 |

## 回应包

回应包为 JSON 文件，`packageType` 为 `family-response`。家人端点击“生成回应包”得到。

关键字段：

| 字段 | 说明 |
|---|---|
| `authorProfile` | 家人端资料 |
| `responses` | 家人回应，含 `responseId`、`storyId`、`revision`、`type` |
| `questions` | 想继续听的问题 |
| `assets` | 语音回应和照片回应的 base64 数据 |

长辈端导入回应包时按 `responseId + revision` 去重，回应不会覆盖原故事正文。

## 明确不伪装的功能

无后端时不提供在线同步、远程家庭共享、在线邀请、对方阅读/送达状态、远程权限撤销或跨设备实时通知。当前离线 MVP 使用 JSON 文件交换完成真实闭环。
