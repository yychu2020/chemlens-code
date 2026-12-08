// Owner-only actual provider receipts for deployment validation. Never exported to the public frontend.
export const ownerUsageEvents = [
  {
    "id": "caption-validation:f2baac29-57e6-41eb-b7f9-3493f1690eb6",
    "sourceSha256": "33a7bea478a5995e7cfb5241abdad1276d5e0ef9ede9c262c0998ff25d80ff4d",
    "title": "2024 JACS pH调控单原子催化剂氧还原性能",
    "at": "2026-11-22T15:18:57.133Z",
    "model": "glm-4.6v",
    "origin": "图注中文补译验证",
    "status": "补译完成",
    "usage": {
      "inputTokens": 475,
      "outputTokens": 209,
      "totalTokens": 684
    }
  },
  {
    "id": "analysis-recovery:202611221521428b8c8a63bf0843a1",
    "sourceSha256": "f22dbd6a7eeec5aaa8c7e4c3f01f22eecab3753512581d3bd008b4d43441dc0b",
    "title": "2026 Nature Catalysis 原位镍氧活性基元促进甲烷部分氧化",
    "at": "2026-11-22T07:22:33.000Z",
    "model": "glm-4.6v",
    "origin": "故障恢复解读验证",
    "status": "解读完成",
    "usage": {
      "inputTokens": 18070,
      "outputTokens": 4311,
      "totalTokens": 22381,
      "cachedInputTokens": 57,
      "reasoningTokens": 0
    }
  },
  {
    "id": "figure-qa:4614e3ce-982d-4f94-aa4c-0bffeb67ef75",
    "paperId": "ruo2-water-paper",
    "figureId": "ruo2-water-figure-4",
    "at": "2026-11-20T03:00:05.896Z",
    "model": "glm-4.6v",
    "origin": "图片问答验证",
    "status": "回答完成",
    "usage": {
      "inputTokens": 2625,
      "outputTokens": 133,
      "totalTokens": 2758,
      "cachedInputTokens": 5,
      "reasoningTokens": 0
    }
  },
  {
    "id": "pdf-direct-test:677efa41-8248-46cc-9111-73571ceaa182",
    "sourceSha256": "6a1658a08a4f2d7db0f7d28b6751e8c3adecf60b6032d27e63144035fa1b33ef",
    "title": "金水界面论文：原PDF直读测试",
    "journal": "JACS Au",
    "year": "2026",
    "at": "2026-11-20T01:41:38.111Z",
    "model": "glm-4.6v",
    "usage": null,
    "origin": "上传流程验证",
    "status": "文件解析失败，服务未返回用量"
  },
  {
    "id": "figure-repair-test:7229b57c-fc71-45d0-9175-27fcc9e8a6d3",
    "sourceSha256": "cf9a415baf27b31ddca305be8ecf083c2feacfe24fa0e44f88249cd0866c1887",
    "title": "铜催化 CO₂ 电解：跨页图片勘误验证",
    "journal": "Nature Catalysis",
    "year": "2026",
    "number": "Fig. 4",
    "at": "2026-11-19T10:46:01.845Z",
    "model": "glm-4.6v",
    "usage": {
      "inputTokens": 15794,
      "outputTokens": 136,
      "totalTokens": 15930
    },
    "origin": "图片勘误验证",
    "status": "勘误完成"
  },
  {
    "id": "discovery:4ebec737-358e-445c-a212-7aa3dd6bfb23",
    "title": "高分文献发现 · 题录评分部署验证",
    "at": "2026-11-23T03:18:41.050Z",
    "model": "glm-4.6v",
    "origin": "文献相关性评分 · 部署验证",
    "status": "评分完成",
    "usage": {
      "inputTokens": 610,
      "outputTokens": 67,
      "totalTokens": 677,
      "cachedInputTokens": 58,
      "reasoningTokens": 0
    }
  }
];
